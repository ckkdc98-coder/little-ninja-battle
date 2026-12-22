import { describe, expect, it } from 'vitest';
import type { FighterProfile, SkillDefinition } from '../types/battle';
import {
  computeUpcomingTimeline,
  simulateBattle,
} from './battleEngine';
import {
  ALL_ELEMENTS,
  ALL_ROLES,
  ALL_STATUSES,
  ALL_TIMINGS,
  AUTHENTIC_TIMINGS,
  BASE_CRIT_MULTIPLIER,
  MAX_BATTLE_TURNS,
  MAX_LOADOUT_CHAKRA,
  SCHOOL_PASSIVE_ENHANCEMENT,
  TOTAL_SKILL_SLOTS,
  UNLOCKED_SKILL_SLOTS,
} from './constants';
import { createSkillMap, validateLoadout } from './loadout';
import { createSeededRng } from './rng';

function makeFighter(overrides: Partial<FighterProfile> = {}): FighterProfile {
  return {
    id: 'hero',
    name: '蒼影',
    title: '暗影見習忍',
    avatarKey: 'hero',
    maxHp: 1600,
    maxChakra: 1700,
    attack: 220,
    defense: 100,
    speed: 1.2,
    critRate: 0,
    dodgeRate: 0,
    blockRate: 0,
    ...overrides,
  };
}

function makeEnemy(overrides: Partial<FighterProfile> = {}): FighterProfile {
  return {
    id: 'enemy',
    name: '赤鬼',
    title: '荒野流忍首領',
    avatarKey: 'enemy',
    maxHp: 1600,
    maxChakra: 1700,
    attack: 210,
    defense: 100,
    speed: 1.35,
    critRate: 0,
    dodgeRate: 0,
    blockRate: 0,
    ...overrides,
  };
}

function makeSkill(overrides: Partial<SkillDefinition> & { id: string; name: string }): SkillDefinition {
  return {
    element: 'fire',
    role: 'attack',
    timing: 'on_attack',
    triggerRate: 100,
    chakraCost: 80,
    damageMultiplier: 1.4,
    description: '測試技能',
    iconEmoji: '🔥',
    spriteIndex: 0,
    ...overrides,
  };
}

describe('Battle Engine Core & Loadout Validation', () => {
  it('1. ATB Speed order: lower speed acts more frequently, upcomingTimeline matches actual turns, and haste/slow shift frequency', () => {
    const fastPlayer = makeFighter({ speed: 1.0, maxHp: 5000, attack: 60 });
    const slowEnemy = makeEnemy({ speed: 2.0, maxHp: 5000, attack: 60 });

    const baseline = simulateBattle(
      { profile: fastPlayer, skills: [] },
      { profile: slowEnemy, skills: [] },
      { seed: 101, maxTurns: 12 },
    );

    const turnActors = baseline.events
      .filter((e) => e.type === 'turn_start')
      .map((e) => e.actorSide);

    // At 1.0 vs 2.0 speed: t=1(P), t=2(P tie-break faster base speed -> P), t=2(E), t=3(P), t=4(P), t=4(E)...
    // Over 12 turns, fast player (1.0) acts 8 times while slow enemy (2.0) acts 4 times.
    expect(baseline.playerStats.turnsTaken).toBe(8);
    expect(baseline.enemyStats.turnsTaken).toBe(4);

    // initialTimeline must match exact first 8 acting sides in turnActors
    expect(baseline.initialTimeline.map((t) => t.side)).toEqual(
      turnActors.slice(0, baseline.initialTimeline.length),
    );

    // Verify computeUpcomingTimeline from mid-battle turn_start snapshot matches subsequent turns
    const turn3Start = baseline.events.find(
      (e) => e.type === 'turn_start' && e.turn === 3,
    )!;
    const projectedAfterTurn3 = computeUpcomingTimeline(
      turn3Start.playerSnapshot,
      turn3Start.enemySnapshot,
      5,
    );
    expect(projectedAfterTurn3.map((t) => t.side)).toEqual(
      turnActors.slice(3, 8),
    );

    // Haste vs Slow: give a slower base player (speed 1.4) +50% opening haste & give enemy +50% opening slow
    const hasteOpening = makeSkill({
      id: 'wind_step',
      name: '疾風步',
      element: 'wind',
      role: 'support',
      timing: 'opening',
      chakraCost: 50,
      damageMultiplier: 0,
      selfStatuses: [{ type: 'haste', duration: 10, magnitude: 60 }],
      targetStatuses: [{ type: 'slow', duration: 10, magnitude: 50 }],
    });

    const modded = simulateBattle(
      {
        profile: makeFighter({ speed: 1.4, maxHp: 5000, attack: 60 }),
        skills: [hasteOpening],
      },
      {
        profile: makeEnemy({ speed: 1.2, maxHp: 5000, attack: 60 }),
        skills: [],
      },
      { seed: 101, maxTurns: 10 },
    );

    // Without haste/slow, speed 1.4 acts LESS than 1.2; with haste+slow, player acts MORE than enemy!
    expect(modded.playerStats.turnsTaken).toBeGreaterThan(
      modded.enemyStats.turnsTaken,
    );
  });

  it('2. opening skills trigger once at turn 0 (faster fighter first) and never re-trigger later', () => {
    const playerOpening = makeSkill({
      id: 'open_barrier',
      name: '玄岩護陣',
      element: 'earth',
      role: 'support',
      timing: 'opening',
      triggerRate: 100,
      chakraCost: 60,
      damageMultiplier: 0,
      shieldAmount: 240,
    });
    const enemyOpening = makeSkill({
      id: 'open_focus',
      name: '殺氣凝神',
      element: 'taijutsu',
      role: 'support',
      timing: 'opening',
      triggerRate: 100,
      chakraCost: 50,
      damageMultiplier: 0,
      selfStatuses: [{ type: 'atk_up', duration: 2, magnitude: 20 }],
    });

    const result = simulateBattle(
      { profile: makeFighter({ speed: 1.3 }), skills: [playerOpening] },
      { profile: makeEnemy({ speed: 1.1 }), skills: [enemyOpening] },
      { seed: 42, maxTurns: 12 },
    );

    const openingEvents = result.events.filter(
      (e) => e.type === 'opening_skill',
    );
    expect(openingEvents).toHaveLength(2);
    // Enemy is faster (1.1 < 1.3), so enemy opening skill fires first at turn 0
    expect(openingEvents[0].actorSide).toBe('enemy');
    expect(openingEvents[0].turn).toBe(0);
    expect(openingEvents[0].log).toMatch(/^\[開場\] 赤鬼 使用 殺氣凝神，/);

    expect(openingEvents[1].actorSide).toBe('player');
    expect(openingEvents[1].turn).toBe(0);
    expect(openingEvents[1].shieldGained).toBe(240);
    expect(openingEvents[1].log).toMatch(/^\[開場\] 蒼影 使用 玄岩護陣，/);

    // Never triggers after turn 0
    const laterOpenings = result.events.filter(
      (e) => e.turn > 0 && (e.skillId === 'open_barrier' || e.skillId === 'open_focus'),
    );
    expect(laterOpenings).toHaveLength(0);
  });

  it('3. on_attack >= 100% total rate guarantees a skill replaces Normal Attack; < 100% mixes skills and Normal Attack', () => {
    const flameSlash = makeSkill({
      id: 'flame_slash',
      name: '火炎斬',
      timing: 'on_attack',
      triggerRate: 55,
      chakraCost: 40,
      damageMultiplier: 1.25,
    });
    const thunderThrust = makeSkill({
      id: 'thunder_thrust',
      name: '雷光突刺',
      element: 'lightning',
      timing: 'on_attack',
      triggerRate: 45,
      chakraCost: 45,
      damageMultiplier: 1.35,
    });

    // Total on_attack rate = 55% + 45% = 100% with ample chakra (3000)
    const guaranteedResult = simulateBattle(
      {
        profile: makeFighter({ maxHp: 6000, maxChakra: 3000, attack: 120 }),
        skills: [flameSlash, thunderThrust],
      },
      {
        profile: makeEnemy({ maxHp: 6000, attack: 100 }),
        skills: [],
      },
      { seed: 2026, maxTurns: 30 },
    );

    expect(guaranteedResult.playerStats.turnsTaken).toBeGreaterThan(10);
    expect(guaranteedResult.playerStats.normalAttacks).toBe(0);
    expect(guaranteedResult.playerStats.skillsTriggered).toBe(
      guaranteedResult.playerStats.turnsTaken,
    );

    // Partial on_attack rate = 45% (< 100%) mixes active skills and normal attacks
    const partialSkill = makeSkill({
      id: 'partial_strike',
      name: '旋風擊',
      element: 'wind',
      timing: 'on_attack',
      triggerRate: 45,
      chakraCost: 30,
      damageMultiplier: 1.2,
    });

    const mixedResult = simulateBattle(
      {
        profile: makeFighter({ maxHp: 8000, maxChakra: 4000, attack: 90 }),
        skills: [partialSkill],
      },
      {
        profile: makeEnemy({ maxHp: 8000, attack: 80, speed: 2.5 }),
        skills: [],
      },
      { seed: 777, maxTurns: 40 },
    );

    expect(mixedResult.playerStats.skillsTriggered).toBeGreaterThan(0);
    expect(mixedResult.playerStats.normalAttacks).toBeGreaterThan(0);
    expect(
      mixedResult.playerStats.skillsTriggered +
        mixedResult.playerStats.normalAttacks,
    ).toBe(mixedResult.playerStats.turnsTaken);
  });

  it('4. same-timing sequential stacking vs cross-timing combo chains (pre_attack -> on_attack -> on_crit -> on_hit)', () => {
    const preBuffA = makeSkill({
      id: 'pre_atk_a',
      name: '剛拳聚氣',
      element: 'taijutsu',
      role: 'support',
      timing: 'pre_attack',
      triggerRate: 100,
      chakraCost: 40,
      damageMultiplier: 0,
      selfStatuses: [{ type: 'atk_up', duration: 2, magnitude: 25 }],
    });
    const preBuffB = makeSkill({
      id: 'pre_atk_b',
      name: '明鏡凝視',
      element: 'genjutsu',
      role: 'support',
      timing: 'pre_attack',
      triggerRate: 100,
      chakraCost: 40,
      damageMultiplier: 0,
      selfStatuses: [{ type: 'crit_up', duration: 2, magnitude: 100 }],
    });
    const mainAttackA = makeSkill({
      id: 'main_a',
      name: '紫電裂刃',
      element: 'lightning',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 80,
      damageMultiplier: 1.5,
    });
    const mainAttackB = makeSkill({
      id: 'main_b',
      name: '赤炎爆裂彈',
      element: 'fire',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 80,
      damageMultiplier: 1.5,
    });
    const onCritFollow = makeSkill({
      id: 'crit_follow',
      name: '雷鳴追斬',
      element: 'lightning',
      timing: 'on_crit',
      triggerRate: 100,
      chakraCost: 50,
      damageMultiplier: 0.85,
    });
    const onHitFollow = makeSkill({
      id: 'hit_follow',
      name: '飛刃暗襲',
      element: 'ninjutsu_tool',
      timing: 'on_hit',
      triggerRate: 100,
      chakraCost: 35,
      damageMultiplier: 0.75,
    });

    const result = simulateBattle(
      {
        profile: makeFighter({ speed: 1.0, maxHp: 3000 }),
        skills: [
          preBuffA,
          preBuffB,
          mainAttackA,
          mainAttackB,
          onCritFollow,
          onHitFollow,
        ],
      },
      {
        profile: makeEnemy({ speed: 2.0, maxHp: 3000 }),
        skills: [],
      },
      { seed: 99, maxTurns: 1 },
    );

    const turn1Skills = result.events.filter(
      (e) =>
        e.turn === 1 &&
        (e.type === 'pre_attack_skill' ||
          e.type === 'active_skill' ||
          e.type === 'on_crit_skill' ||
          e.type === 'on_hit_skill'),
    );

    // Both pre_attack skills stacked, EXACTLY ONE on_attack skill fired, followed by on_crit and on_hit!
    expect(turn1Skills.map((e) => e.type)).toEqual([
      'pre_attack_skill',
      'pre_attack_skill',
      'active_skill',
      'on_crit_skill',
      'on_hit_skill',
    ]);
    expect(turn1Skills[0].skillId).toBe('pre_atk_a');
    expect(turn1Skills[1].skillId).toBe('pre_atk_b');
    expect(['main_a', 'main_b']).toContain(turn1Skills[2].skillId);
    expect(turn1Skills[2].isCrit).toBe(true);
    expect(turn1Skills[3].skillId).toBe('crit_follow');
    expect(turn1Skills[4].skillId).toBe('hit_follow');
  });

  it('5. chakra consumption deducts exact cost; insufficient chakra emits chakra_shortage and falls back to Normal Attack', () => {
    const heavyJutsu = makeSkill({
      id: 'heavy_tidal_surge',
      name: '滄溟怒潮',
      element: 'water',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 120,
      damageMultiplier: 1.6,
    });

    // Player starts with 150 chakra: Turn 1 spends 120 -> 30 left; next player turn has < 120 -> chakra_shortage + normal_attack
    const result = simulateBattle(
      {
        profile: makeFighter({
          maxChakra: 150,
          maxHp: 3000,
          speed: 1.0,
        }),
        skills: [heavyJutsu],
      },
      {
        profile: makeEnemy({
          maxHp: 3000,
          speed: 2.5,
        }),
        skills: [],
      },
      { seed: 55, maxTurns: 3 },
    );

    const turn1Skill = result.events.find(
      (e) => e.turn === 1 && e.type === 'active_skill',
    )!;
    expect(turn1Skill).toBeDefined();
    expect(turn1Skill.chakraSpent).toBe(120);
    expect(turn1Skill.playerSnapshot.chakra).toBe(30);

    const turn2Shortage = result.events.find(
      (e) => e.turn === 2 && e.type === 'chakra_shortage',
    );
    const turn2Normal = result.events.find(
      (e) => e.turn === 2 && e.type === 'normal_attack',
    );
    expect(turn2Shortage).toBeDefined();
    expect(turn2Normal).toBeDefined();
    expect(turn2Normal!.skillName).toBe('普通攻擊');
    expect(turn2Normal!.chakraSpent).toBe(0);
    expect(turn2Normal!.playerSnapshot.chakra).toBe(30);
    expect(turn2Normal!.log).toMatch(/^\[第2回合\] 蒼影 使用 普通攻擊，/);
  });

  it('6. seal status blocks skills and forces Normal Attack even with >= 100% on_attack rate and full chakra', () => {
    const enemyOpeningSeal = makeSkill({
      id: 'crimson_ward_seal',
      name: '禁紋封咒',
      element: 'seal',
      role: 'control',
      timing: 'opening',
      triggerRate: 100,
      chakraCost: 70,
      damageMultiplier: 0,
      targetStatuses: [{ type: 'seal', duration: 1, magnitude: 1 }],
    });

    const playerPreSkill = makeSkill({
      id: 'pre_heal',
      name: '青蓮療愈',
      element: 'medical',
      role: 'heal',
      timing: 'pre_attack',
      triggerRate: 100,
      chakraCost: 50,
      damageMultiplier: 0,
      healAmount: 150,
    });
    const playerGuaranteedMain = makeSkill({
      id: 'guaranteed_fire',
      name: '熾羽連彈',
      element: 'fire',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 80,
      damageMultiplier: 1.5,
    });

    const result = simulateBattle(
      {
        profile: makeFighter({ speed: 1.0, maxChakra: 1700, maxHp: 3000 }),
        skills: [playerPreSkill, playerGuaranteedMain],
      },
      {
        profile: makeEnemy({ speed: 1.5, maxHp: 3000 }),
        skills: [enemyOpeningSeal],
      },
      { seed: 12, maxTurns: 3 },
    );

    // Turn 1: Player is sealed -> seal_blocked + normal_attack, 0 chakra spent
    const turn1Seal = result.events.find(
      (e) => e.turn === 1 && e.type === 'seal_blocked',
    );
    const turn1Normal = result.events.find(
      (e) => e.turn === 1 && e.type === 'normal_attack',
    );
    const turn1Active = result.events.find(
      (e) => e.turn === 1 && e.type === 'active_skill',
    );
    expect(turn1Seal).toBeDefined();
    expect(turn1Normal).toBeDefined();
    expect(turn1Active).toBeUndefined();
    expect(turn1Normal!.playerSnapshot.chakra).toBe(1700);

    // Seal duration was 1, so on Player's next turn (Turn 3) seal has expired and active_skill fires!
    const laterActive = result.events.find(
      (e) => e.actorSide === 'player' && e.type === 'active_skill',
    );
    expect(laterActive).toBeDefined();
  });

  it('7. turn-start DoT (burn/poison/bleed) & HoT (regen) resolve accurately, including immediate DoT KO', () => {
    const tripleDotSkill = makeSkill({
      id: 'venom_flame_blade',
      name: '毒炎血刃',
      element: 'fire',
      role: 'attack',
      timing: 'opening',
      triggerRate: 100,
      chakraCost: 90,
      damageMultiplier: 0,
      selfStatuses: [{ type: 'regen', duration: 3, magnitude: 120 }],
      targetStatuses: [
        { type: 'burn', duration: 3, magnitude: 100 },
        { type: 'poison', duration: 3, magnitude: 90 },
        { type: 'bleed', duration: 3, magnitude: 80 },
      ],
    });

    // Enemy only has 250 HP; total DoT on Enemy's Turn 1 = 100 + 90 + 80 = 270 -> fatal DoT KO!
    const dotKoResult = simulateBattle(
      {
        profile: makeFighter({ speed: 1.5, maxHp: 1600 }),
        skills: [tripleDotSkill],
      },
      {
        profile: makeEnemy({ speed: 1.0, maxHp: 250 }),
        skills: [],
      },
      { seed: 33 },
    );

    expect(dotKoResult.winner).toBe('player');
    expect(dotKoResult.endReason).toBe('ko');
    expect(dotKoResult.totalTurns).toBe(1);
    const dotEvents = dotKoResult.events.filter((e) => e.type === 'dot_tick');
    expect(dotEvents).toHaveLength(3); // 100 + 90 + 80 (KO on 3rd tick)
    expect(dotKoResult.finalEnemy.hp).toBe(0);
    expect(dotKoResult.playerStats.damageDealt).toBe(250);
    expect(dotKoResult.enemyStats.damageTaken).toBe(250);
    // Enemy died from DoT at start of turn 1 before attacking
    expect(dotKoResult.enemyStats.normalAttacks).toBe(0);

    // Verify HoT (`regen`) restores HP up to maxHp after taking damage
    const regenSkill = makeSkill({
      id: 'medical_regen',
      name: '生生不息訣',
      element: 'medical',
      role: 'heal',
      timing: 'opening',
      triggerRate: 100,
      chakraCost: 60,
      damageMultiplier: 0,
      selfStatuses: [{ type: 'regen', duration: 3, magnitude: 95 }],
    });

    const hotResult = simulateBattle(
      {
        profile: makeFighter({ speed: 1.4, maxHp: 1600, attack: 80 }),
        skills: [regenSkill],
      },
      {
        profile: makeEnemy({ speed: 1.0, maxHp: 1600, attack: 240 }),
        skills: [],
      },
      { seed: 88, maxTurns: 3 },
    );

    // Enemy attacks at Turn 1, then Player's Turn 2 starts and regen heals 95 HP
    const hotTick = hotResult.events.find(
      (e) => e.type === 'hot_tick' && e.actorSide === 'player' && e.turn === 2,
    )!;
    expect(hotTick).toBeDefined();
    expect(hotTick.heal).toBe(95);
    expect(hotResult.playerStats.healingDone).toBeGreaterThanOrEqual(95);
  });

  it('8. stun and freeze crowd-control skip the afflicted actor turn (turn_skipped)', () => {
    const stunOpening = makeSkill({
      id: 'lightning_stun',
      name: '雷縛麻痺',
      element: 'lightning',
      role: 'control',
      timing: 'opening',
      triggerRate: 100,
      chakraCost: 70,
      damageMultiplier: 0,
      targetStatuses: [{ type: 'stun', duration: 1, magnitude: 1 }],
    });
    const freezeSkill = makeSkill({
      id: 'ice_prison',
      name: '冰牢封鎖',
      element: 'water',
      role: 'control',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 85,
      damageMultiplier: 1.1,
      targetStatuses: [{ type: 'freeze', duration: 1, magnitude: 1 }],
    });

    const result = simulateBattle(
      {
        profile: makeFighter({ speed: 1.3, maxHp: 3000 }),
        skills: [stunOpening, freezeSkill],
      },
      {
        profile: makeEnemy({ speed: 1.0, maxHp: 3000 }),
        skills: [],
      },
      { seed: 64, maxTurns: 4 },
    );

    const skippedEvents = result.events.filter(
      (e) => e.type === 'turn_skipped' && e.actorSide === 'enemy',
    );
    expect(skippedEvents.length).toBeGreaterThanOrEqual(2);
    expect(skippedEvents[0].statusType).toBe('stun');
    expect(skippedEvents[1].statusType).toBe('freeze');
    expect(result.enemyStats.turnsSkipped).toBe(skippedEvents.length);
  });

  it('9. Crit >= 230%, Dodge + on_dodge, Block (40% reduction) + on_block, Shield absorption, atk_up, on_damaged counter guard, and low_hp maxUsesPerBattle', () => {
    // 9a. Crit >= 230% & atk_up damage buff verification
    const strike = makeSkill({
      id: 'clean_strike',
      name: '烈風掌',
      element: 'wind',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 50,
      damageMultiplier: 1.4,
    });

    const nonCritRes = simulateBattle(
      { profile: makeFighter({ critRate: 0, speed: 1.0 }), skills: [strike] },
      { profile: makeEnemy({ speed: 2.0 }), skills: [] },
      { seed: 1, maxTurns: 1 },
    );
    const critRes = simulateBattle(
      { profile: makeFighter({ critRate: 100, speed: 1.0 }), skills: [strike] },
      { profile: makeEnemy({ speed: 2.0 }), skills: [] },
      { seed: 1, maxTurns: 1 },
    );
    const atkUpOpening = makeSkill({
      id: 'power_aura',
      name: '破限燃魂',
      element: 'taijutsu',
      role: 'support',
      timing: 'opening',
      triggerRate: 100,
      chakraCost: 40,
      damageMultiplier: 0,
      selfStatuses: [{ type: 'atk_up', duration: 2, magnitude: 40 }],
    });
    const buffedRes = simulateBattle(
      {
        profile: makeFighter({ critRate: 0, speed: 1.0 }),
        skills: [atkUpOpening, strike],
      },
      { profile: makeEnemy({ speed: 2.0 }), skills: [] },
      { seed: 1, maxTurns: 1 },
    );

    const baseDmg = nonCritRes.events.find((e) => e.type === 'active_skill')!.damage!;
    const critDmg = critRes.events.find((e) => e.type === 'active_skill')!.damage!;
    const buffedDmg = buffedRes.events.find((e) => e.type === 'active_skill')!.damage!;

    expect(critDmg).toBeGreaterThanOrEqual(baseDmg * BASE_CRIT_MULTIPLIER);
    expect(buffedDmg).toBeGreaterThan(baseDmg);

    // 9b. Dodge avoids damage and triggers on_dodge counter
    const dodgeCounter = makeSkill({
      id: 'flash_counter',
      name: '殘影反斬',
      element: 'wind',
      timing: 'on_dodge',
      triggerRate: 100,
      chakraCost: 45,
      damageMultiplier: 1.2,
      guaranteedHit: true,
    });

    const dodgeRes = simulateBattle(
      { profile: makeFighter({ speed: 2.0 }), skills: [dodgeCounter], },
      { profile: makeEnemy({ speed: 1.0 }), skills: [strike] },
      {
        // First roll: enemy on_attack selection (<100); second roll: player dodge check (<75% dodge_up)
        rng: (() => {
          const vals = [0.1, 0.1, 0.1, 0.1, 0.9, 0.9];
          let idx = 0;
          return () => vals[idx++ % vals.length];
        })(),
        maxTurns: 1,
      },
    );
    // Give player base dodgeRate 60 so roll 0.1 (10 < 60) deterministically dodges
    const dodgeVerified = simulateBattle(
      {
        profile: makeFighter({ speed: 2.0, dodgeRate: 60 }),
        skills: [dodgeCounter],
      },
      { profile: makeEnemy({ speed: 1.0 }), skills: [strike] },
      {
        rng: () => 0.05,
        maxTurns: 1,
      },
    );
    expect(dodgeRes).toBeDefined();
    const dodgedAttack = dodgeVerified.events.find(
      (e) => e.type === 'active_skill' && e.actorSide === 'enemy',
    )!;
    const dodgeReply = dodgeVerified.events.find(
      (e) => e.type === 'on_dodge_skill',
    )!;
    expect(dodgedAttack.isDodge).toBe(true);
    expect(dodgedAttack.damage).toBe(0);
    expect(dodgeVerified.playerStats.dodges).toBe(1);
    expect(dodgeReply).toBeDefined();
    expect(dodgeReply.isCounter).toBe(true);
    expect(dodgeReply.damage).toBeGreaterThan(0);

    // 9c. Block reduces incoming damage by 40% and triggers on_block; Shield absorbs before HP
    const openingShield = makeSkill({
      id: 'earth_shield',
      name: '岩鎧護盾',
      element: 'earth',
      role: 'support',
      timing: 'opening',
      triggerRate: 100,
      chakraCost: 50,
      damageMultiplier: 0,
      shieldAmount: 80,
    });
    const blockCounter = makeSkill({
      id: 'guard_counter',
      name: '金剛反震',
      element: 'earth',
      timing: 'on_block',
      triggerRate: 100,
      chakraCost: 40,
      damageMultiplier: 1.1,
    });

    const blockShieldRes = simulateBattle(
      {
        profile: makeFighter({ speed: 2.0, blockRate: 70 }),
        skills: [openingShield, blockCounter],
      },
      {
        profile: makeEnemy({ speed: 1.0, attack: 220 }),
        skills: [strike],
      },
      {
        rng: () => 0.1, // <70% blockRate -> blocks; 0% crit/dodge on defaults
        maxTurns: 1,
      },
    );

    const blockedHit = blockShieldRes.events.find(
      (e) => e.type === 'active_skill' && e.actorSide === 'enemy',
    )!;
    const blockReply = blockShieldRes.events.find(
      (e) => e.type === 'on_block_skill',
    )!;
    expect(blockedHit.isBlock).toBe(true);
    expect(blockedHit.shieldAbsorbed).toBe(80);
    // Expected blocked damage = round(baseDmg_enemy * 0.6), minus 80 shield absorbed!
    expect(
      blockedHit.damage! + (blockedHit.shieldAbsorbed ?? 0),
    ).toBeLessThan(baseDmg);
    expect(blockShieldRes.playerStats.shieldAbsorbed).toBe(80);
    expect(blockShieldRes.playerStats.blocks).toBe(1);
    expect(blockReply).toBeDefined();
    expect(blockReply.isCounter).toBe(true);

    // 9d. Mutual on_damaged counters NEVER loop infinitely + low_hp respects maxUsesPerBattle
    const mutualCounter = makeSkill({
      id: 'thorns_counter',
      name: '疾電反震',
      element: 'lightning',
      timing: 'on_damaged',
      triggerRate: 100,
      chakraCost: 30,
      damageMultiplier: 1.0,
    });
    const emergencyHeal = makeSkill({
      id: 'emergency_med',
      name: '緊急醫療術',
      element: 'medical',
      role: 'heal',
      timing: 'low_hp',
      triggerRate: 100,
      chakraCost: 40,
      hpThresholdPercent: 50,
      maxUsesPerBattle: 1,
      damageMultiplier: 0,
      healAmount: 220,
    });

    const counterAndLowHpRes = simulateBattle(
      {
        profile: makeFighter({ maxHp: 1000, attack: 260, speed: 1.0 }),
        skills: [mutualCounter, emergencyHeal],
      },
      {
        profile: makeEnemy({ maxHp: 1000, attack: 260, speed: 1.1 }),
        skills: [mutualCounter],
      },
      { seed: 303 },
    );

    // On Turn 1, player hits enemy -> enemy fires at most 1 on_damaged counter (player does NOT counter enemy's counter!)
    const turn1Counters = counterAndLowHpRes.events.filter(
      (e) => e.turn === 1 && e.type === 'on_damaged_skill',
    );
    expect(turn1Counters).toHaveLength(1);
    expect(turn1Counters[0].actorSide).toBe('enemy');
    expect(turn1Counters[0].isCounter).toBe(true);

    // Player's low_hp skill has maxUsesPerBattle: 1, so it triggers exactly once in the entire battle
    const lowHpEvents = counterAndLowHpRes.events.filter(
      (e) => e.type === 'low_hp_skill' && e.actorSide === 'player',
    );
    expect(lowHpEvents).toHaveLength(1);
    expect(lowHpEvents[0].heal).toBe(220);
  });

  it('10. KO victory/defeat detection, damageDealt === damageTaken stats consistency, and 100-turn timeout HP% win/loss rule', () => {
    const finisher = makeSkill({
      id: 'vortex_strike',
      name: '旋風連破',
      element: 'wind',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 60,
      damageMultiplier: 2.2,
    });

    const koBattle = simulateBattle(
      { profile: makeFighter({ attack: 280 }), skills: [finisher] },
      { profile: makeEnemy({ maxHp: 900 }), skills: [] },
      { seed: 21 },
    );

    expect(koBattle.winner).toBe('player');
    expect(koBattle.endReason).toBe('ko');
    expect(koBattle.finalEnemy.hp).toBe(0);
    expect(koBattle.playerStats.damageDealt).toBe(
      koBattle.enemyStats.damageTaken,
    );
    expect(koBattle.enemyStats.damageDealt).toBe(
      koBattle.playerStats.damageTaken,
    );

    // 60-turn timeout: ultra-tanky fighters survive all 60 turns; lower HP% loses
    const tankBattle = simulateBattle(
      {
        profile: makeFighter({
          maxHp: 50_000,
          attack: 90,
          defense: 80,
          speed: 1.3,
        }),
        skills: [],
      },
      {
        profile: makeEnemy({
          maxHp: 50_000,
          attack: 160,
          defense: 80,
          speed: 1.1,
        }),
        skills: [],
      },
      { seed: 500 },
    );

    expect(tankBattle.totalTurns).toBe(MAX_BATTLE_TURNS);
    expect(tankBattle.endReason).toBe('timeout');
    expect(tankBattle.winner).toBe('enemy');
    expect(tankBattle.finalEnemy.hpPercent).toBeGreaterThan(
      tankBattle.finalPlayer.hpPercent,
    );
    expect(tankBattle.playerStats.damageDealt).toBe(
      tankBattle.enemyStats.damageTaken,
    );
    expect(tankBattle.enemyStats.damageDealt).toBe(
      tankBattle.playerStats.damageTaken,
    );
  });

  it('11. Loadout validation enforces 1..10 unlocked slots (of 10), uniqueness, <= 900 chakra budget, and per-timing probabilities', () => {
    const pool: SkillDefinition[] = [
      makeSkill({ id: 's1', name: '火炎斬', timing: 'on_attack', triggerRate: 60, chakraCost: 90 }),
      makeSkill({ id: 's2', name: '奔雷裂空', element: 'lightning', timing: 'on_attack', triggerRate: 45, chakraCost: 110 }),
      makeSkill({ id: 's3', name: '疾影聚力', element: 'wind', role: 'support', timing: 'pre_attack', triggerRate: 70, chakraCost: 80, damageMultiplier: 0 }),
      makeSkill({ id: 's4', name: '碧波水幕', element: 'water', role: 'support', timing: 'opening', triggerRate: 100, chakraCost: 95, damageMultiplier: 0, shieldAmount: 200 }),
      makeSkill({ id: 's5', name: '醫療掌', element: 'medical', role: 'heal', timing: 'low_hp', triggerRate: 100, chakraCost: 100, damageMultiplier: 0, healAmount: 260 }),
      makeSkill({ id: 's6', name: '封印鎖', element: 'seal', role: 'control', timing: 'on_hit', triggerRate: 50, chakraCost: 95, damageMultiplier: 0 }),
      makeSkill({ id: 's7', name: '究極奧義', element: 'fire', timing: 'on_attack', triggerRate: 100, chakraCost: 150 }),
      makeSkill({ id: 's8', name: '大招八', element: 'earth', timing: 'on_hit', triggerRate: 30, chakraCost: 300 }),
      makeSkill({ id: 's9', name: '小招九', element: 'water', timing: 'on_hit', triggerRate: 10, chakraCost: 30 }),
      makeSkill({ id: 's10', name: '小招十', element: 'wind', timing: 'on_hit', triggerRate: 10, chakraCost: 30 }),
      makeSkill({ id: 's11', name: '小招十一', element: 'fire', timing: 'on_hit', triggerRate: 10, chakraCost: 30 }),
    ];
    const map = createSkillMap(pool);

    // Empty loadout -> invalid
    const emptyRes = validateLoadout([], map);
    expect(emptyRes.valid).toBe(false);
    expect(emptyRes.unlockedSlots).toBe(UNLOCKED_SKILL_SLOTS);
    expect(emptyRes.totalSlots).toBe(TOTAL_SKILL_SLOTS);

    // > 10 skills -> invalid
    const tooManyRes = validateLoadout(
      ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10', 's11'],
      map,
    );
    expect(tooManyRes.valid).toBe(false);

    // Duplicate skill -> invalid
    const dupRes = validateLoadout(['s1', 's1', 's3'], map);
    expect(dupRes.valid).toBe(false);
    expect(dupRes.errors.some((msg) => msg.includes('重複'))).toBe(true);

    // Over chakra budget (> 900): 640 + 300 = 940 > 900
    const overBudgetRes = validateLoadout(
      ['s1', 's2', 's4', 's5', 's6', 's7', 's8'],
      map,
    );
    expect(overBudgetRes.isOverBudget).toBe(true);
    expect(overBudgetRes.totalChakraCost).toBe(940);
    expect(overBudgetRes.maxChakraBudget).toBe(MAX_LOADOUT_CHAKRA);
    expect(overBudgetRes.valid).toBe(false);
    expect(overBudgetRes.errors.some((msg) => msg.includes('超支'))).toBe(true);

    // Valid balanced 6-skill loadout: 90 + 110 + 80 + 95 + 100 + 95 = 570 <= 580
    const recordLookup = Object.fromEntries(pool.map((s) => [s.id, s]));
    const validRes = validateLoadout(
      ['s1', 's2', 's3', 's4', 's5', 's6'],
      recordLookup,
    );
    expect(validRes.valid).toBe(true);
    expect(validRes.isOverBudget).toBe(false);
    expect(validRes.totalChakraCost).toBe(570);
    expect(validRes.onAttackTotalRate).toBe(105);
    expect(validRes.onAttackGuaranteed).toBe(true);
    expect(validRes.estimatedMetrics.timingDiversity).toBe(5);
    expect(validRes.estimatedMetrics.controlCount).toBe(1);
    expect(validRes.estimatedMetrics.elements).toHaveLength(6);

    const onAtkBreakdown = validRes.timingBreakdown.find(
      (t) => t.timing === 'on_attack',
    )!;
    expect(onAtkBreakdown.skillCount).toBe(2);
    expect(onAtkBreakdown.totalTriggerRate).toBe(105);
    expect(onAtkBreakdown.isGuaranteed).toBe(true);
    expect(onAtkBreakdown.totalChakraCost).toBe(200);
  });

  it('12. deterministic RNG reproducibility & changing equipped skills alters battle events and outcome on same seed', () => {
    expect(ALL_ELEMENTS).toHaveLength(10);
    expect(ALL_TIMINGS).toHaveLength(13);
    expect(ALL_ROLES).toHaveLength(4);

    const rngA = createSeededRng(123456);
    const rngB = createSeededRng(123456);
    const seqA = Array.from({ length: 10 }, () => rngA());
    const seqB = Array.from({ length: 10 }, () => rngB());
    expect(seqA).toEqual(seqB);

    const weakLoadout = [
      makeSkill({
        id: 'weak_dart',
        name: '飛鏢投擲',
        element: 'ninjutsu_tool',
        timing: 'on_attack',
        triggerRate: 50,
        chakraCost: 30,
        damageMultiplier: 1.05,
      }),
    ];

    const comboLoadout = [
      makeSkill({
        id: 'open_shield',
        name: '水鏡護壁',
        element: 'water',
        role: 'support',
        timing: 'opening',
        triggerRate: 100,
        chakraCost: 60,
        damageMultiplier: 0,
        shieldAmount: 280,
      }),
      makeSkill({
        id: 'pre_rage',
        name: '雷鎧活化',
        element: 'lightning',
        role: 'support',
        timing: 'pre_attack',
        triggerRate: 100,
        chakraCost: 50,
        damageMultiplier: 0,
        selfStatuses: [{ type: 'atk_up', duration: 2, magnitude: 35 }],
      }),
      makeSkill({
        id: 'heavy_crimson',
        name: '赤蓮焚天斬',
        element: 'fire',
        timing: 'on_attack',
        triggerRate: 100,
        chakraCost: 110,
        damageMultiplier: 1.65,
        targetStatuses: [{ type: 'burn', duration: 2, magnitude: 85 }],
      }),
      makeSkill({
        id: 'chase_fang',
        name: '風刃追擊',
        element: 'wind',
        timing: 'on_hit',
        triggerRate: 100,
        chakraCost: 45,
        damageMultiplier: 0.8,
      }),
    ];

    const bossSkills = [
      makeSkill({
        id: 'boss_strike',
        name: '暗影重斬',
        element: 'taijutsu',
        timing: 'on_attack',
        triggerRate: 100,
        chakraCost: 75,
        damageMultiplier: 1.55,
      }),
    ];

    const hero = makeFighter({ maxHp: 1600, maxChakra: 1700, attack: 215, speed: 1.2 });
    const boss = makeEnemy({ maxHp: 1750, maxChakra: 1700, attack: 235, speed: 1.15 });

    const runWeak1 = simulateBattle(
      { profile: hero, skills: weakLoadout },
      { profile: boss, skills: bossSkills },
      { seed: 8888 },
    );
    const runWeak2 = simulateBattle(
      { profile: hero, skills: weakLoadout },
      { profile: boss, skills: bossSkills },
      { seed: 8888 },
    );
    const runCombo = simulateBattle(
      { profile: hero, skills: comboLoadout },
      { profile: boss, skills: bossSkills },
      { seed: 8888 },
    );

    // Exact determinism on same seed + loadout
    expect(runWeak1).toEqual(runWeak2);

    // Changing loadout on the exact same seed changes events, damage, and flips defeat -> victory!
    expect(runWeak1.winner).toBe('enemy');
    expect(runCombo.winner).toBe('player');
    expect(runCombo.playerStats.damageDealt).toBeGreaterThan(
      runWeak1.playerStats.damageDealt,
    );

    // Verify every skill/normal-attack combat log adheres to `[開場]` or `[第N回合] 角色 使用 技能，效果…`
    const skillLogs = runCombo.events.filter(
      (e) =>
        e.type === 'opening_skill' ||
        e.type === 'pre_attack_skill' ||
        e.type === 'active_skill' ||
        e.type === 'normal_attack' ||
        e.type === 'on_hit_skill',
    );
    expect(skillLogs.length).toBeGreaterThan(0);
    for (const ev of skillLogs) {
      if (ev.turn === 0) {
        expect(ev.log).toMatch(/^\[開場\] .+ 使用 .+，.+/);
      } else {
        expect(ev.log).toMatch(/^\[第\d+回合\] .+ 使用 .+，.+/);
      }
    }
  });

  it('13. turn_start skills, cleanseDebuffs, cooldowns, chakraRestore, and chakraDrain behave accurately', () => {
    const enemyDebuffOpener = makeSkill({
      id: 'curse_fog',
      name: '幻霧破甲',
      element: 'genjutsu',
      role: 'control',
      timing: 'opening',
      triggerRate: 100,
      chakraCost: 60,
      damageMultiplier: 0,
      targetStatuses: [
        { type: 'def_down', duration: 3, magnitude: 30 },
        { type: 'slow', duration: 3, magnitude: 30 },
      ],
    });

    const playerTurnStartCleanse = makeSkill({
      id: 'sage_meditation',
      name: '靈息淨心',
      element: 'medical',
      role: 'support',
      timing: 'turn_start',
      triggerRate: 100,
      chakraCost: 40,
      cooldown: 2,
      damageMultiplier: 0,
      cleanseDebuffs: true,
      chakraRestore: 90,
      chakraDrain: 75,
      selfStatuses: [{ type: 'atk_up', duration: 2, magnitude: 20 }],
    });

    const res = simulateBattle(
      {
        profile: makeFighter({ speed: 1.0, maxHp: 4000, maxChakra: 500 }),
        skills: [playerTurnStartCleanse],
      },
      {
        profile: makeEnemy({ speed: 3.5, maxHp: 4000, maxChakra: 500 }),
        skills: [enemyDebuffOpener],
      },
      { seed: 404, maxTurns: 5 },
    );

    const turnStartEvents = res.events.filter(
      (e) => e.type === 'turn_start_skill' && e.actorSide === 'player',
    );
    // Player acts on Turns 1 (fires), 2 (cd=2), 3 (cd=1), Enemy acts on Turn 4, Player acts on Turn 5 (cd=0 -> fires again!)
    expect(turnStartEvents.map((e) => e.turn)).toEqual([1, 5]);
    expect(
      turnStartEvents[0].playerSnapshot.statuses.some((s) => s.isDebuff),
    ).toBe(false);
    expect(turnStartEvents[0].chakraRestored).toBe(40); // 500 - 40 + 40 capped at maxChakra 500
    expect(turnStartEvents[0].chakraDrained).toBe(75);
  });

  it('14. guaranteedHit bypasses 100% dodge, bonusCritMultiplier exceeds 230%, def_down amplifies damage, and equal HP% timeout draws', () => {
    const guaranteedCritSkill = makeSkill({
      id: 'sky_thunder_fall',
      name: '天穹落雷',
      element: 'lightning',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 90,
      damageMultiplier: 1.5,
      guaranteedHit: true,
      bonusCritRate: 100,
      bonusCritMultiplier: 0.4, // 2.3 + 0.4 = 2.7x!
      shieldMaxHpRatio: 0.1,
      healMaxHpRatio: 0.1,
    });

    const plainSkill = makeSkill({
      id: 'plain_sky_thunder',
      name: '雷擊',
      element: 'lightning',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 90,
      damageMultiplier: 1.5,
      guaranteedHit: true,
    });

    const armorBreakPre = makeSkill({
      id: 'armor_break',
      name: '碎甲印',
      element: 'earth',
      role: 'control',
      timing: 'pre_attack',
      triggerRate: 100,
      chakraCost: 40,
      damageMultiplier: 0,
      targetStatuses: [{ type: 'def_down', duration: 2, magnitude: 30 }],
    });

    const nonCritVsElusive = simulateBattle(
      { profile: makeFighter({ speed: 1.0, critRate: 0 }), skills: [plainSkill] },
      { profile: makeEnemy({ speed: 2.0, dodgeRate: 100 }), skills: [] },
      { seed: 7, maxTurns: 1 },
    );

    const defDownVsElusive = simulateBattle(
      {
        profile: makeFighter({ speed: 1.0, critRate: 0 }),
        skills: [armorBreakPre, plainSkill],
      },
      { profile: makeEnemy({ speed: 2.0, dodgeRate: 100 }), skills: [] },
      { seed: 7, maxTurns: 1 },
    );

    const superCritVsElusive = simulateBattle(
      {
        profile: makeFighter({ speed: 1.0, critRate: 0, maxHp: 1600 }),
        skills: [guaranteedCritSkill],
      },
      { profile: makeEnemy({ speed: 2.0, dodgeRate: 100 }), skills: [] },
      { seed: 7, maxTurns: 1 },
    );

    const nonCritHit = nonCritVsElusive.events.find((e) => e.type === 'active_skill')!;
    const defDownHit = defDownVsElusive.events.find((e) => e.type === 'active_skill')!;
    const superCritHit = superCritVsElusive.events.find((e) => e.type === 'active_skill')!;

    expect(nonCritHit.isDodge).toBeUndefined();
    expect(superCritHit.isDodge).toBeUndefined();
    expect(defDownHit.damage!).toBeGreaterThan(nonCritHit.damage!);
    expect(superCritHit.isCrit).toBe(true);
    expect(superCritHit.damage!).toBeGreaterThanOrEqual(
      Math.ceil(nonCritHit.damage! * 2.7),
    );
    expect(superCritHit.shieldGained).toBe(160); // 10% of 1600 maxHp

    // Equal HP% timeout -> draw
    const mirrorFighter = makeFighter({ maxHp: 10_000, attack: 100, speed: 1.0 });
    const mirrorEnemy = makeEnemy({ maxHp: 10_000, attack: 100, speed: 1.0 });
    const drawRes = simulateBattle(
      { profile: mirrorFighter, skills: [] },
      { profile: mirrorEnemy, skills: [] },
      { seed: 10, maxTurns: 2 },
    );
    expect(drawRes.endReason).toBe('timeout');
    expect(drawRes.winner).toBe('draw');
  });

  it('15. Authentic shared candidate pool (< 100% single weighted pick vs >= 100% independent), school passives (+3%), and Bloodboil (+15% rate & 20% recoil)', () => {
    expect(AUTHENTIC_TIMINGS).toEqual([
      'opening',
      'pre_attack',
      'before_enemy_turn',
      'on_attack',
      'before_hit',
      'on_hit',
      'on_damaged',
      'on_death',
    ]);
    expect(ALL_STATUSES).toHaveLength(31);
    expect(SCHOOL_PASSIVE_ENHANCEMENT).toBe(0.03);

    const pre100A = makeSkill({
      id: 'pre_100_a',
      name: '必發前奏甲',
      timing: 'pre_attack',
      triggerRate: 100,
      chakraCost: 10,
      damageMultiplier: 0,
    });
    const pre100B = makeSkill({
      id: 'pre_100_b',
      name: '必發前奏乙',
      timing: 'pre_attack',
      triggerRate: 100,
      chakraCost: 10,
      damageMultiplier: 0,
    });
    const preSubA = makeSkill({
      id: 'pre_sub_a',
      name: '候選前奏一',
      timing: 'pre_attack',
      triggerRate: 40,
      chakraCost: 10,
      damageMultiplier: 0,
    });
    const preSubB = makeSkill({
      id: 'pre_sub_b',
      name: '候選前奏二',
      timing: 'pre_attack',
      triggerRate: 40,
      chakraCost: 10,
      damageMultiplier: 0,
    });
    const preSubC = makeSkill({
      id: 'pre_sub_c',
      name: '候選前奏三',
      timing: 'pre_attack',
      triggerRate: 40,
      chakraCost: 10,
      damageMultiplier: 0,
    });

    // Even with rng = 0.01 (which would pass every independent <40% check), shared pool picks ONLY ONE <100% skill!
    const lowRollPool = simulateBattle(
      {
        profile: makeFighter({ speed: 1.0, maxHp: 3000 }),
        skills: [pre100A, pre100B, preSubA, preSubB, preSubC],
      },
      { profile: makeEnemy({ speed: 2.0, maxHp: 3000 }), skills: [] },
      { rng: () => 0.01, maxTurns: 1 },
    );
    const lowRollPreIds = lowRollPool.events
      .filter((e) => e.turn === 1 && e.type === 'pre_attack_skill')
      .map((e) => e.skillId);
    expect(lowRollPreIds).toEqual(['pre_100_a', 'pre_100_b', 'pre_sub_a']);

    // With rng = 0.5 (0.5 * 120 = 60 -> falls into 2nd bucket [40, 80)), ONLY pre_sub_b is selected!
    const midRollPool = simulateBattle(
      {
        profile: makeFighter({ speed: 1.0, maxHp: 3000 }),
        skills: [pre100A, pre100B, preSubA, preSubB, preSubC],
      },
      { profile: makeEnemy({ speed: 2.0, maxHp: 3000 }), skills: [] },
      { rng: () => 0.5, maxTurns: 1 },
    );
    const midRollPreIds = midRollPool.events
      .filter((e) => e.turn === 1 && e.type === 'pre_attack_skill')
      .map((e) => e.skillId);
    expect(midRollPreIds).toEqual(['pre_100_a', 'pre_100_b', 'pre_sub_b']);

    // Bloodboil (+15%) + enableSchoolPassives (+3%): 85% * 1.18 = 100.3 -> rounds to 100% guaranteed!
    // Plus Rasengan (30% recoil) + Bloodboil (20% recoil on chakra skill) emit recoil without breaking stats invariant!
    const bloodboil = makeSkill({
      id: 'bloodboil',
      name: '熱血',
      element: 'fire',
      role: 'support',
      timing: 'pre_attack',
      triggerRate: 100,
      chakraCost: 40,
      specialMechanic: 'bloodboil',
    });
    const rasengan = makeSkill({
      id: 'rasengan',
      name: '螺旋丸',
      element: 'wind',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 90,
      damageMultiplier: 1.8,
      specialMechanic: 'rasengan',
    });
    const galeFollow = makeSkill({
      id: 'gale_follow',
      name: '烈風掌',
      element: 'wind',
      timing: 'on_hit',
      triggerRate: 85,
      chakraCost: 40,
      damageMultiplier: 1.08,
      specialMechanic: 'gale_palm',
    });

    const rawNoPassive = simulateBattle(
      { profile: makeFighter({ speed: 1.0, maxHp: 3000 }), skills: [rasengan] },
      { profile: makeEnemy({ speed: 3.0, maxHp: 3000 }), skills: [] },
      { rng: () => 0.96, maxTurns: 1, enableSchoolPassives: false },
    );
    const withPassiveAndBloodboil = simulateBattle(
      {
        profile: makeFighter({ speed: 1.0, maxHp: 3000 }),
        skills: [bloodboil, rasengan, galeFollow],
      },
      { profile: makeEnemy({ speed: 3.0, maxHp: 3000 }), skills: [] },
      { rng: () => 0.96, maxTurns: 2, enableSchoolPassives: true },
    );

    const rawRasenganDmg = rawNoPassive.events.find(
      (e) => e.skillId === 'rasengan',
    )!.damage!;
    const enhancedRasenganDmg = withPassiveAndBloodboil.events.find(
      (e) => e.turn === 1 && e.skillId === 'rasengan',
    )!.damage!;
    expect(enhancedRasenganDmg).toBeGreaterThan(rawRasenganDmg);

    // 85% * (1 + 0.03 + 0.15) = 100% -> galeFollow fires even on rng = 0.96!
    expect(
      withPassiveAndBloodboil.events.some(
        (e) => e.turn === 1 && e.skillId === 'gale_follow',
      ),
    ).toBe(true);
    // Bloodboil is 1x/battle (only triggers pre_attack_skill once on Turn 1, not Turn 2)
    expect(
      withPassiveAndBloodboil.events.filter(
        (e) => e.type === 'pre_attack_skill' && e.skillId === 'bloodboil',
      ),
    ).toHaveLength(1);
    // Rasengan 30% recoil + Bloodboil 20% recoil on Rasengan + Bloodboil 20% recoil on Gale Palm follow-up, and cross-side stats remain exact!
    const turn1GaleDmg = withPassiveAndBloodboil.events.find(
      (e) => e.turn === 1 && e.skillId === 'gale_follow',
    )!.damage!;
    const turn1Recoils = withPassiveAndBloodboil.events.filter(
      (e) => e.turn === 1 && e.type === 'recoil',
    );
    expect(turn1Recoils).toHaveLength(3);
    expect(turn1Recoils[0].damage).toBe(Math.round(enhancedRasenganDmg * 0.3));
    expect(turn1Recoils[1].damage).toBe(Math.round(enhancedRasenganDmg * 0.2));
    expect(turn1Recoils[2].damage).toBe(Math.round(turn1GaleDmg * 0.2));
    expect(withPassiveAndBloodboil.playerStats.damageDealt).toBe(
      withPassiveAndBloodboil.enemyStats.damageTaken,
    );
    expect(withPassiveAndBloodboil.enemyStats.damageDealt).toBe(
      withPassiveAndBloodboil.playerStats.damageTaken,
    );
  });

  it('16. before_enemy_turn mechanics: Giant Waterfall debuff gate & 3-stun shared cap, Great Mud River 50% slow, Earth Prison chakra steal + DEF shred, and Sexy Technique charm + Lightning cleanse', () => {
    const giantWaterfall = makeSkill({
      id: 'giant_waterfall',
      name: '大瀑布之術',
      element: 'water',
      role: 'control',
      timing: 'before_enemy_turn',
      triggerRate: 100,
      chakraCost: 45,
      specialMechanic: 'giant_waterfall',
    });
    const greatStrength = makeSkill({
      id: 'great_strength',
      name: '怪力',
      element: 'taijutsu',
      role: 'attack',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 0,
      damageMultiplier: 1.0,
      specialMechanic: 'great_strength',
    });
    const enemyLiquorAndSelfBurn = makeSkill({
      id: 'enemy_liquor',
      name: '烈酒',
      element: 'ninjutsu_tool',
      role: 'control',
      timing: 'opening',
      triggerRate: 100,
      chakraCost: 30,
      specialMechanic: 'liquor',
      selfStatuses: [{ type: 'burn', duration: 3, magnitude: 20 }],
    });

    // Without any debuff on Player, Giant Waterfall does NOT trigger
    const noDebuffRes = simulateBattle(
      { profile: makeFighter({ speed: 2.0, maxHp: 5000 }), skills: [giantWaterfall] },
      { profile: makeEnemy({ speed: 1.0, maxHp: 5000 }), skills: [] },
      { seed: 1, maxTurns: 1 },
    );
    expect(
      noDebuffRes.events.some((e) => e.type === 'before_enemy_skill'),
    ).toBe(false);

    // With Liquor debuff on Player, Giant Waterfall triggers before Enemy's Turn 1, clears Enemy's burn, and shares 3-stun cap with Great Strength!
    const stunCapRes = simulateBattle(
      {
        profile: makeFighter({ speed: 1.1, maxHp: 9000, attack: 90 }),
        skills: [giantWaterfall, greatStrength],
      },
      {
        profile: makeEnemy({ speed: 1.0, maxHp: 9000, attack: 80 }),
        skills: [enemyLiquorAndSelfBurn],
      },
      { seed: 16, maxTurns: 14 },
    );
    const turn1Waterfall = stunCapRes.events.find(
      (e) => e.turn === 1 && e.skillId === 'giant_waterfall',
    );
    expect(turn1Waterfall).toBeDefined();
    expect(
      turn1Waterfall!.enemySnapshot.statuses.some((s) => s.type === 'burn'),
    ).toBe(false);
    const enemyStunApplications = stunCapRes.events.filter(
      (e) =>
        e.type === 'status_applied' &&
        e.targetSide === 'enemy' &&
        e.statusType === 'stun',
    );
    expect(enemyStunApplications).toHaveLength(3); // Strict 3-stun/battle shared cap!

    // Great Mud River: 1x/battle 50% slow + nextActionTime pushback
    const greatMudRiver = makeSkill({
      id: 'great_mud_river',
      name: '土流大河',
      element: 'earth',
      role: 'control',
      timing: 'before_enemy_turn',
      triggerRate: 100,
      chakraCost: 50,
      specialMechanic: 'great_mud_river',
    });
    const mudRiverRes = simulateBattle(
      { profile: makeFighter({ speed: 2.0, maxHp: 4000 }), skills: [greatMudRiver] },
      { profile: makeEnemy({ speed: 1.2, maxHp: 4000 }), skills: [] },
      { seed: 2, maxTurns: 4 },
    );
    const mudEvents = mudRiverRes.events.filter(
      (e) => e.type === 'before_enemy_skill' && e.skillId === 'great_mud_river',
    );
    expect(mudEvents).toHaveLength(1);
    const slowApplied = mudRiverRes.events.find(
      (e) => e.type === 'status_applied' && e.statusType === 'slow',
    )!;
    expect(slowApplied.enemySnapshot.effectiveSpeed).toBe(1.8); // 1.2 * 1.5
    expect(slowApplied.enemySnapshot.nextActionTime).toBe(3.0); // pushed from 2.4 to 1.2 + 1.8 = 3.0!

    // Earth Prison: steals 3% target Max Chakra (doubled if target has double_chakra) & permanently shreds 20% DEF
    const earthPrison = makeSkill({
      id: 'earth_prison',
      name: '土牢堂無',
      element: 'earth',
      role: 'control',
      timing: 'before_enemy_turn',
      triggerRate: 100,
      chakraCost: 40,
      specialMechanic: 'earth_prison',
    });
    const prisonRes = simulateBattle(
      {
        profile: makeFighter({
          speed: 1.3,
          maxHp: 4000,
          maxChakra: 1000,
          attack: 200,
        }),
        skills: [earthPrison],
      },
      {
        profile: makeEnemy({
          speed: 1.0,
          maxHp: 4000,
          maxChakra: 1000,
          defense: 200,
        }),
        skills: [],
      },
      { seed: 3, maxTurns: 2 },
    );
    const baselineNoPrison = simulateBattle(
      {
        profile: makeFighter({
          speed: 1.3,
          maxHp: 4000,
          maxChakra: 1000,
          attack: 200,
        }),
        skills: [],
      },
      {
        profile: makeEnemy({
          speed: 1.0,
          maxHp: 4000,
          maxChakra: 1000,
          defense: 200,
        }),
        skills: [],
      },
      { seed: 3, maxTurns: 2 },
    );
    const prisonEv = prisonRes.events.find((e) => e.skillId === 'earth_prison')!;
    expect(prisonEv.chakraDrained).toBe(30); // 3% of 1000
    expect(prisonEv.chakraRestored).toBe(30); // stolen back to Player (1000 - 40 + 30 = 990)
    expect(prisonEv.playerSnapshot.chakra).toBe(990);
    expect(prisonEv.enemySnapshot.chakra).toBe(970);
    const playerHitAfterPrison = prisonRes.events.find(
      (e) => e.actorSide === 'player' && e.type === 'normal_attack',
    )!.damage!;
    const playerHitBaseline = baselineNoPrison.events.find(
      (e) => e.actorSide === 'player' && e.type === 'normal_attack',
    )!.damage!;
    expect(playerHitAfterPrison).toBeGreaterThan(playerHitBaseline);

    // Sexy Technique: buff-gated charm (2 turns) + removed by Lightning (Chidori)
    const sexyTech = makeSkill({
      id: 'sexy_technique',
      name: '色誘術',
      element: 'genjutsu',
      role: 'control',
      timing: 'before_enemy_turn',
      triggerRate: 100,
      chakraCost: 40,
      specialMechanic: 'sexy_technique',
    });
    const chidori = makeSkill({
      id: 'chidori',
      name: '千鳥',
      element: 'lightning',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 80,
      damageMultiplier: 1.6,
      specialMechanic: 'chidori',
    });
    const enemyBuffOpener = makeSkill({
      id: 'enemy_buff',
      name: '鬥氣強化',
      element: 'taijutsu',
      role: 'support',
      timing: 'opening',
      triggerRate: 100,
      chakraCost: 20,
      damageMultiplier: 0,
      selfStatuses: [{ type: 'atk_up', duration: 3, magnitude: 20 }],
    });
    const charmRes = simulateBattle(
      {
        profile: makeFighter({ speed: 1.2, maxHp: 4000 }),
        skills: [sexyTech, chidori],
      },
      {
        profile: makeEnemy({ speed: 1.0, maxHp: 4000 }),
        skills: [enemyBuffOpener],
      },
      { seed: 5, maxTurns: 2 },
    );
    // Turn 1: Enemy has atk_up -> Player charms Enemy -> Enemy skips Turn 1 (`charm`)
    const turn1Skip = charmRes.events.find(
      (e) => e.turn === 1 && e.type === 'turn_skipped',
    )!;
    expect(turn1Skip.statusType).toBe('charm');
    // Turn 2: Player hits Enemy with Lightning Chidori -> removes remaining charm & applies daze!
    const turn2Chidori = charmRes.events.find(
      (e) => e.turn === 2 && e.skillId === 'chidori',
    )!;
    expect(
      turn2Chidori.enemySnapshot.statuses.some((s) => s.type === 'charm'),
    ).toBe(false);
    expect(
      charmRes.events.some(
        (e) => e.turn === 2 && e.statusType === 'daze',
      ),
    ).toBe(true);
  });

  it('17. before_hit mechanics: Mud Wall 60% melee reflect (skips ranged), Substitution evade + burn copy, mutual exclusion, Static Field + Lightning absorption, and Prayer Invincible', () => {
    const mudWall = makeSkill({
      id: 'mud_wall',
      name: '土流壁',
      element: 'earth',
      role: 'support',
      timing: 'before_hit',
      triggerRate: 19,
      chakraCost: 45,
      isInternalRoll: true,
      specialMechanic: 'mud_wall',
    });
    const substitution = makeSkill({
      id: 'substitution',
      name: '替身術',
      element: 'genjutsu',
      role: 'support',
      timing: 'before_hit',
      triggerRate: 17,
      chakraCost: 40,
      isInternalRoll: true,
      specialMechanic: 'substitution',
    });
    const fireball = makeSkill({
      id: 'fireball',
      name: '豪火球之術',
      element: 'fire',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 60,
      damageMultiplier: 1.3,
      isRanged: true,
      specialMechanic: 'fireball',
    });

    // 17a. Mud Wall blocks melee attack (0 damage taken) and reflects 60% back via `reflect` event
    const mudMeleeRes = simulateBattle(
      { profile: makeFighter({ speed: 2.0, maxHp: 2000 }), skills: [mudWall] },
      { profile: makeEnemy({ speed: 1.0, maxHp: 2000, attack: 250 }), skills: [] },
      { rng: () => 0.05, maxTurns: 1 },
    );
    const reflectEv = mudMeleeRes.events.find((e) => e.type === 'reflect')!;
    expect(reflectEv).toBeDefined();
    expect(reflectEv.damage).toBeGreaterThan(0);
    expect(mudMeleeRes.finalPlayer.hp).toBe(2000);
    expect(mudMeleeRes.finalEnemy.hp).toBe(2000 - reflectEv.damage!);
    expect(mudMeleeRes.playerStats.damageDealt).toBe(
      mudMeleeRes.enemyStats.damageTaken,
    );

    // Mud Wall does NOT trigger against ranged Fireball
    const mudVsRanged = simulateBattle(
      { profile: makeFighter({ speed: 2.0, maxHp: 2000 }), skills: [mudWall] },
      { profile: makeEnemy({ speed: 1.0, maxHp: 2000, attack: 250 }), skills: [fireball] },
      { rng: () => 0.05, maxTurns: 1 },
    );
    expect(mudVsRanged.events.some((e) => e.type === 'reflect')).toBe(false);
    expect(mudVsRanged.finalPlayer.hp).toBeLessThan(2000);

    // 17b. Substitution evades attack completely & copies burning attacker's burn
    const selfBurningEnemy = makeSkill({
      id: 'self_burn_open',
      name: '燃身訣',
      element: 'fire',
      role: 'support',
      timing: 'opening',
      triggerRate: 100,
      chakraCost: 20,
      damageMultiplier: 0,
      selfStatuses: [{ type: 'burn', duration: 2, magnitude: 45 }],
    });
    const subRes = simulateBattle(
      { profile: makeFighter({ speed: 2.0, maxHp: 2000 }), skills: [substitution] },
      {
        profile: makeEnemy({ speed: 1.0, maxHp: 2000, attack: 250 }),
        skills: [selfBurningEnemy, fireball],
      },
      { rng: () => 0.05, maxTurns: 1 },
    );
    expect(
      subRes.events.some(
        (e) => e.type === 'before_hit_skill' && e.skillId === 'substitution',
      ),
    ).toBe(true);
    expect(subRes.finalPlayer.hp).toBe(2000);
    expect(
      subRes.finalPlayer.statuses.some(
        (s) => s.type === 'burn' && s.magnitude === 45,
      ),
    ).toBe(true);

    // 17c. Mutual exclusion: equipping BOTH Substitution and Mud Wall on rng = 0.01 activates ONLY ONE on the same hit
    const bothInternalRes = simulateBattle(
      {
        profile: makeFighter({ speed: 2.0, maxHp: 2000 }),
        skills: [substitution, mudWall],
      },
      { profile: makeEnemy({ speed: 1.0, maxHp: 2000, attack: 250 }), skills: [] },
      { rng: () => 0.01, maxTurns: 1 },
    );
    const subTriggered = bothInternalRes.events.filter(
      (e) => e.skillId === 'substitution',
    ).length;
    const mudTriggered = bothInternalRes.events.filter(
      (e) => e.skillId === 'mud_wall',
    ).length;
    expect(subTriggered + mudTriggered).toBe(1);

    // 17d. Static Field grants 18% Max HP shield & reduces Lightning damage by 1/3; Prayer grants Invincible (0 dmg)
    const staticField = makeSkill({
      id: 'static_field',
      name: '靜電結界',
      element: 'lightning',
      role: 'support',
      timing: 'before_hit',
      triggerRate: 100,
      chakraCost: 50,
      specialMechanic: 'static_field',
    });
    const chidori = makeSkill({
      id: 'chidori_hit',
      name: '千鳥',
      element: 'lightning',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 80,
      damageMultiplier: 1.6,
      specialMechanic: 'chidori',
    });
    const staticRes = simulateBattle(
      { profile: makeFighter({ speed: 2.0, maxHp: 2000 }), skills: [staticField] },
      {
        profile: makeEnemy({ speed: 1.0, maxHp: 2000, attack: 220 }),
        skills: [chidori],
      },
      { seed: 17, maxTurns: 1 },
    );
    const noStaticRes = simulateBattle(
      { profile: makeFighter({ speed: 2.0, maxHp: 2000 }), skills: [] },
      {
        profile: makeEnemy({ speed: 1.0, maxHp: 2000, attack: 220 }),
        skills: [chidori],
      },
      { seed: 17, maxTurns: 1 },
    );
    const staticEv = staticRes.events.find((e) => e.skillId === 'static_field')!;
    expect(staticEv.shieldGained).toBe(360); // 18% of 2000
    const rawChidoriDmg = noStaticRes.events.find(
      (e) => e.skillId === 'chidori_hit',
    )!.damage!;
    const staticChidoriEv = staticRes.events.find(
      (e) => e.skillId === 'chidori_hit',
    )!;
    // Reduced by 1/3 -> absorbed < rawChidoriDmg
    expect(
      (staticChidoriEv.damage ?? 0) + (staticChidoriEv.shieldAbsorbed ?? 0),
    ).toBe(Math.round((rawChidoriDmg * 2) / 3));

    const prayer = makeSkill({
      id: 'prayer',
      name: '祈禱',
      element: 'water',
      role: 'support',
      timing: 'on_damaged',
      triggerRate: 100,
      chakraCost: 60,
      specialMechanic: 'prayer',
    });
    const prayerRes = simulateBattle(
      { profile: makeFighter({ speed: 3.0, maxHp: 2000 }), skills: [prayer] },
      { profile: makeEnemy({ speed: 1.0, maxHp: 2000, attack: 200 }), skills: [] },
      { seed: 9, maxTurns: 2 },
    );
    // Turn 1: Enemy hits Player -> Player casts Prayer -> Turn 2: Enemy hits Player again for 0 damage!
    const turn2EnemyAtk = prayerRes.events.find(
      (e) => e.turn === 2 && e.type === 'normal_attack' && e.actorSide === 'enemy',
    )!;
    expect(turn2EnemyAtk.damage).toBe(0);
  });

  it('18. on_death Creation Rebirth revives to 25% Max HP (reduced 70% by Dead Demon) and is BLOCKED when stunned by Great Strength', () => {
    const creationRebirth = makeSkill({
      id: 'creation_rebirth',
      name: '創造再生',
      element: 'medical',
      role: 'heal',
      timing: 'on_death',
      triggerRate: 100,
      chakraCost: 80,
      specialMechanic: 'creation_rebirth',
    });
    const lethalSlash = makeSkill({
      id: 'lethal_slash',
      name: '致命一閃',
      element: 'wind',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 50,
      damageMultiplier: 3.0,
    });

    // 18a. Normal lethal blow triggers Creation Rebirth once (25% of 1600 = 400 HP), battle continues until 2nd lethal blow!
    const reviveRes = simulateBattle(
      {
        profile: makeFighter({ speed: 2.0, maxHp: 1600, defense: 0 }),
        skills: [creationRebirth],
      },
      {
        profile: makeEnemy({ speed: 1.0, maxHp: 1600, attack: 650 }),
        skills: [lethalSlash],
      },
      { rng: () => 0.1, maxTurns: 5 },
    );
    const reviveEvents = reviveRes.events.filter((e) => e.type === 'revive');
    expect(reviveEvents).toHaveLength(1);
    expect(reviveEvents[0].turn).toBe(1);
    expect(reviveEvents[0].heal).toBe(400); // 25% of 1600
    expect(reviveRes.totalTurns).toBeGreaterThan(1);
    expect(reviveRes.winner).toBe('enemy');

    // 18b. Dead Demon reduces Creation Rebirth heal by 70% (400 * 0.30 = 120 HP)
    const enemyDeadDemonOpen = makeSkill({
      id: 'open_dead_demon',
      name: '屍鬼封盡',
      element: 'seal',
      role: 'control',
      timing: 'opening',
      triggerRate: 100,
      chakraCost: 60,
      specialMechanic: 'dead_demon',
    });
    const reducedReviveRes = simulateBattle(
      {
        profile: makeFighter({ speed: 2.0, maxHp: 1600, defense: 0 }),
        skills: [creationRebirth],
      },
      {
        profile: makeEnemy({ speed: 1.0, maxHp: 1600, attack: 650 }),
        skills: [enemyDeadDemonOpen, lethalSlash],
      },
      { rng: () => 0.1, maxTurns: 1 },
    );
    const reducedReviveEv = reducedReviveRes.events.find(
      (e) => e.type === 'revive',
    )!;
    expect(reducedReviveEv).toBeDefined();
    expect(reducedReviveEv.heal).toBe(120);

    // 18c. Great Strength inflicts stun on lethal blow -> BLOCKS Creation Rebirth -> immediate Turn 1 KO!
    const greatStrength = makeSkill({
      id: 'lethal_great_strength',
      name: '怪力',
      element: 'taijutsu',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 0,
      damageMultiplier: 1.0,
      specialMechanic: 'great_strength',
    });
    const blockedByStunRes = simulateBattle(
      {
        profile: makeFighter({ speed: 2.0, maxHp: 500, defense: 0 }),
        skills: [creationRebirth],
      },
      {
        profile: makeEnemy({ speed: 1.0, maxHp: 1600, attack: 600 }),
        skills: [greatStrength],
      },
      { rng: () => 0.1, maxTurns: 5 },
    );
    expect(blockedByStunRes.events.some((e) => e.type === 'revive')).toBe(false);
    expect(blockedByStunRes.totalTurns).toBe(1);
    expect(blockedByStunRes.winner).toBe('enemy');
  });

  it('19. Elemental combos: Liquor + Fireball Ignite + Mist-Hide Burn immunity & Sunset cancel; Crystal Blade 1-dmg Freeze + 2x Shatter; Detonating Clay; Flying Thunder God & 4-Daze cap', () => {
    const liquor = makeSkill({
      id: 'liquor',
      name: '烈酒',
      element: 'ninjutsu_tool',
      role: 'control',
      timing: 'opening',
      triggerRate: 100,
      chakraCost: 30,
      specialMechanic: 'liquor',
    });
    const fireball = makeSkill({
      id: 'fireball',
      name: '豪火球之術',
      element: 'fire',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 60,
      damageMultiplier: 1.3,
      isRanged: true,
      specialMechanic: 'fireball',
    });
    const galePalm = makeSkill({
      id: 'gale_palm',
      name: '烈風掌',
      element: 'wind',
      timing: 'on_hit',
      triggerRate: 100,
      chakraCost: 40,
      specialMechanic: 'gale_palm',
    });
    const windstorm = makeSkill({
      id: 'windstorm',
      name: '風砂陣',
      element: 'wind',
      timing: 'on_damaged',
      triggerRate: 100,
      chakraCost: 45,
      specialMechanic: 'windstorm_array',
    });
    const sunset = makeSkill({
      id: 'sunset',
      name: '落日',
      element: 'fire',
      role: 'support',
      timing: 'opening',
      triggerRate: 100,
      chakraCost: 50,
      specialMechanic: 'sunset',
    });
    const mistHide = makeSkill({
      id: 'mist_hide',
      name: '霧隱之術',
      element: 'water',
      role: 'support',
      timing: 'opening',
      triggerRate: 100,
      chakraCost: 50,
      specialMechanic: 'mist_hide',
    });

    // 19a. Liquor + Fireball ignites Drunk enemy (40% of actual dmg), and ranged Fireball skips melee Gale Palm & Windstorm Array
    const igniteRes = simulateBattle(
      {
        profile: makeFighter({ speed: 1.0, maxHp: 3000 }),
        skills: [liquor, fireball, galePalm],
      },
      {
        profile: makeEnemy({ speed: 2.0, maxHp: 3000 }),
        skills: [windstorm],
      },
      { seed: 19, maxTurns: 1 },
    );
    const fbEvent = igniteRes.events.find((e) => e.skillId === 'fireball')!;
    const burnStatus = igniteRes.finalEnemy.statuses.find(
      (s) => s.type === 'burn',
    )!;
    expect(burnStatus).toBeDefined();
    expect(burnStatus.remainingTurns).toBe(3);
    expect(burnStatus.magnitude).toBe(Math.round(fbEvent.damage! * 0.4));
    expect(igniteRes.events.some((e) => e.skillId === 'gale_palm')).toBe(false);
    expect(igniteRes.events.some((e) => e.skillId === 'windstorm')).toBe(false);

    // Enemy slower -> Mist-Hide casts after Player's Sunset, cancelling Sunset & making both sides immune to Burn!
    const mistCancelsSunset = simulateBattle(
      {
        profile: makeFighter({ speed: 1.0, maxHp: 3000 }),
        skills: [sunset, liquor, fireball],
      },
      {
        profile: makeEnemy({ speed: 1.5, maxHp: 3000 }),
        skills: [mistHide],
      },
      { rng: () => 0.99, maxTurns: 1 },
    );
    expect(
      mistCancelsSunset.finalPlayer.statuses.some((s) => s.type === 'sunset'),
    ).toBe(false);
    expect(
      mistCancelsSunset.finalEnemy.statuses.some((s) => s.type === 'mist_hide'),
    ).toBe(true);
    expect(
      mistCancelsSunset.finalEnemy.statuses.some((s) => s.type === 'burn'),
    ).toBe(false);

    // 19b. Crystal Blade deals 1 base damage, freezes target; Fireball deals 0 to Frozen; non-Fire attack deals 2x guaranteed hit & shatters!
    const crystalBlade = makeSkill({
      id: 'crystal_blade',
      name: '冰晶刃',
      element: 'water',
      role: 'control',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 70,
      cooldown: 5,
      specialMechanic: 'crystal_blade',
    });
    const guaranteedCrystal = { ...crystalBlade, guaranteedHit: true };
    const crystalCombo = simulateBattle(
      {
        profile: makeFighter({ speed: 1.0, maxHp: 4000, attack: 200 }),
        skills: [guaranteedCrystal],
      },
      {
        profile: makeEnemy({ speed: 2.8, maxHp: 4000, dodgeRate: 100 }),
        skills: [],
      },
      { seed: 25, maxTurns: 4 },
    );
    // Turn 1: Crystal Blade deals 1 damage & freezes Enemy; Player's next Normal Attack is guaranteedHit, 2x dmg, and shatters freeze; Player's following Normal Attack against 100% dodge misses!
    const turn1Crystal = crystalCombo.events.find(
      (e) => e.turn === 1 && e.skillId === 'crystal_blade',
    )!;
    const playerNormals = crystalCombo.events.filter(
      (e) => e.actorSide === 'player' && e.type === 'normal_attack',
    );
    const turn2Shatter = playerNormals[0]!;
    const nextUnfrozenNormal = playerNormals[1]!;
    expect(turn1Crystal.damage).toBe(1);
    expect(turn2Shatter.isDodge).toBeUndefined();
    expect(
      turn2Shatter.enemySnapshot.statuses.some((s) => s.type === 'freeze'),
    ).toBe(false);
    expect(nextUnfrozenNormal.isDodge).toBe(true); // Freeze shattered, so 100% dodge works again!

    // Compare Turn 2 shatter damage against normal unfrozen hit -> exact 2x!
    const unfrozenNormal = simulateBattle(
      { profile: makeFighter({ speed: 1.0, maxHp: 4000, attack: 200 }), skills: [] },
      { profile: makeEnemy({ speed: 10.0, maxHp: 4000, dodgeRate: 0 }), skills: [] },
      { seed: 25, maxTurns: 1 },
    );
    const singleNormalDmg = unfrozenNormal.events.find(
      (e) => e.type === 'normal_attack',
    )!.damage!;
    expect(turn2Shatter.damage).toBe(singleNormalDmg * 2);

    // Fireball against Frozen target deals 0 damage and keeps freeze intact
    const fbVsFrozen = simulateBattle(
      {
        profile: makeFighter({ speed: 1.0, maxHp: 4000 }),
        skills: [guaranteedCrystal, fireball],
      },
      { profile: makeEnemy({ speed: 2.8, maxHp: 4000 }), skills: [] },
      { rng: () => 0.1, maxTurns: 2 },
    );
    const turn2Fb = fbVsFrozen.events.find(
      (e) => e.turn === 2 && e.skillId === 'fireball',
    )!;
    expect(turn2Fb.damage).toBe(0);
    expect(
      turn2Fb.enemySnapshot.statuses.some((s) => s.type === 'freeze'),
    ).toBe(true);

    // 19c. Detonating Clay accumulates actual damage and detonates for 100% on expiration
    const detonatingClay = makeSkill({
      id: 'detonating_clay',
      name: '起爆黏土',
      element: 'earth',
      role: 'attack',
      timing: 'pre_attack',
      triggerRate: 100,
      chakraCost: 60,
      specialMechanic: 'detonating_clay',
    });
    const clayRes = simulateBattle(
      {
        profile: makeFighter({ speed: 1.0, maxHp: 5000, attack: 220 }),
        skills: [detonatingClay],
      },
      {
        profile: makeEnemy({ speed: 1.1, maxHp: 5000, attack: 80 }),
        skills: [],
      },
      { seed: 31, maxTurns: 5 },
    );
    const detonateEv = clayRes.events.find((e) => e.type === 'detonate')!;
    expect(detonateEv).toBeDefined();
    // Player attacked twice before Enemy's 2nd turn detonation -> detonate damage equals sum of Player's hits before detonation!
    const hitsBeforeDetonate = clayRes.events
      .filter(
        (e) =>
          e.id < detonateEv.id &&
          e.actorSide === 'player' &&
          (e.damage ?? 0) > 0,
      )
      .reduce((sum, e) => sum + (e.damage ?? 0), 0);
    expect(detonateEv.damage).toBe(hitsBeforeDetonate);
    expect(clayRes.playerStats.damageDealt).toBe(clayRes.enemyStats.damageTaken);

    // 19d. Flying Thunder God 100% initial deploy -> 7% Max HP thundercloud_tick + 0-chakra shift + 4-Daze cap
    const ftg = makeSkill({
      id: 'ftg',
      name: '飛雷神之術',
      element: 'lightning',
      role: 'attack',
      timing: 'pre_attack',
      triggerRate: 100,
      chakraCost: 75,
      specialMechanic: 'flying_thunder_god',
    });
    const chidori = makeSkill({
      id: 'chidori_daze',
      name: '千鳥',
      element: 'lightning',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 40,
      specialMechanic: 'chidori',
    });
    const thunderfall = makeSkill({
      id: 'thunderfall_daze',
      name: '落雷',
      element: 'lightning',
      timing: 'on_hit',
      triggerRate: 100,
      chakraCost: 30,
      specialMechanic: 'thunderfall',
    });
    const ftgRes = simulateBattle(
      {
        profile: makeFighter({ speed: 1.0, maxHp: 9000, maxChakra: 3000, attack: 90 }),
        skills: [ftg, chidori, thunderfall],
      },
      {
        profile: makeEnemy({ speed: 1.1, maxHp: 2000, attack: 80 }),
        skills: [],
      },
      { rng: () => 0.9, maxTurns: 10 }, // 0.9 >= 30% so cloud stays on Enemy without shifting back!
    );
    const firstFtg = ftgRes.events.find((e) => e.skillId === 'ftg')!;
    expect(firstFtg.chakraSpent).toBe(75);
    const cloudTick = ftgRes.events.find((e) => e.type === 'thundercloud_tick')!;
    expect(cloudTick).toBeDefined();
    expect(cloudTick.damage).toBe(140); // 7% of 2000
    const dazeOnEnemy = ftgRes.events.filter(
      (e) =>
        e.type === 'status_applied' &&
        e.targetSide === 'enemy' &&
        e.statusType === 'daze',
    );
    expect(dazeOnEnemy).toHaveLength(4); // Shared 4-daze/battle cap across FTG + Chidori + Thunderfall!
  });

  it('20. Eight Trigram double_chakra, Death Mirage HP+CP drain & chakra-spend clear, Five Elements Seal vs Taijutsu Lotus, Dead Demon + Cursed Seal, Eight Gates speed, Medical 3-heal cap & 0-chakra loadout validation', () => {
    // 20a. Eight Trigram Palm permanently doubles target's skill chakra costs
    const eightTrigram = makeSkill({
      id: 'eight_trigram',
      name: '八卦六十四掌',
      element: 'taijutsu',
      role: 'control',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 0,
      specialMechanic: 'eight_trigram',
    });
    const enemyStrike = makeSkill({
      id: 'enemy_wind_slash',
      name: '風斬',
      element: 'wind',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 85,
      damageMultiplier: 1.3,
    });
    const trigramRes = simulateBattle(
      { profile: makeFighter({ speed: 1.0, maxHp: 3000 }), skills: [eightTrigram] },
      { profile: makeEnemy({ speed: 1.2, maxHp: 3000 }), skills: [enemyStrike] },
      { seed: 20, maxTurns: 2 },
    );
    const enemyCastAfterTrigram = trigramRes.events.find(
      (e) => e.turn === 2 && e.skillId === 'enemy_wind_slash',
    )!;
    expect(enemyCastAfterTrigram.chakraSpent).toBe(170); // 85 * 2!

    // 20b. Death Mirage Jutsu drains 6% Max HP & 6% Max Chakra; NOT cleared by 0-chakra Lotus, CLEARED when spending chakra!
    const deathMirage = makeSkill({
      id: 'death_mirage',
      name: '死司憑血',
      element: 'genjutsu',
      role: 'control',
      timing: 'on_hit',
      triggerRate: 100,
      chakraCost: 50,
      guaranteedHit: true,
      specialMechanic: 'death_mirage',
    });
    const lotus = makeSkill({
      id: 'lotus',
      name: '表蓮華',
      element: 'taijutsu',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 0,
      cooldown: 3,
      specialMechanic: 'lotus',
    });
    const chakraSpendSkill = makeSkill({
      id: 'chakra_blade',
      name: '查克拉手術刀',
      element: 'medical',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 60,
      specialMechanic: 'chakra_blade',
    });
    const mirageRes = simulateBattle(
      { profile: makeFighter({ speed: 1.0, maxHp: 4000, maxChakra: 1000 }), skills: [deathMirage] },
      {
        profile: makeEnemy({ speed: 1.1, maxHp: 2000, maxChakra: 1000 }),
        skills: [lotus, chakraSpendSkill],
      },
      { rng: () => 0.01, maxTurns: 6 },
    );
    // Turn 2 (Enemy): Death Mirage ticks 6% of 2000 = 120 HP & 6% of 1000 = 60 CP; Enemy casts 0-chakra Lotus -> Death Mirage REMAINS!
    const turn2MirageTick = mirageRes.events.find(
      (e) => e.turn === 2 && e.type === 'dot_tick' && e.statusType === 'death_mirage',
    )!;
    expect(turn2MirageTick.damage).toBe(120);
    expect(turn2MirageTick.chakraDrained).toBe(60);
    const turn2Lotus = mirageRes.events.find(
      (e) => e.turn === 2 && e.skillId === 'lotus',
    )!;
    expect(turn2Lotus.chakraSpent).toBe(0);
    expect(
      turn2Lotus.enemySnapshot.statuses.some((s) => s.type === 'death_mirage'),
    ).toBe(true);
    // Turn 4 (Enemy's next turn): Enemy skips turn due to Lotus self-`weak`!
    expect(
      mirageRes.events.some(
        (e) => e.turn === 4 && e.type === 'turn_skipped' && e.statusType === 'weak',
      ),
    ).toBe(true);
    // Turn 6 (Enemy's turn while Lotus is on cooldown): Enemy casts Chakra Blade (spends 60 chakra, drains 15% of 1000 = 150 CP from Player) -> CLEARS Death Mirage!
    const turn6ChakraBlade = mirageRes.events.find(
      (e) => e.turn === 6 && e.skillId === 'chakra_blade',
    )!;
    expect(turn6ChakraBlade.chakraDrained).toBe(150);
    expect(
      turn6ChakraBlade.enemySnapshot.statuses.some(
        (s) => s.type === 'death_mirage',
      ),
    ).toBe(false);

    // 20c. Five Elements Seal blocks Fire skill while allowing 0-chakra Taijutsu, and Cursed Seal halves seal duration (5 -> 2) & boosts missing-HP ATK; Tailed Beast Heart cannot cleanse five_elem_seal
    const fiveElemSeal = makeSkill({
      id: 'five_elem_seal',
      name: '五行封印',
      element: 'seal',
      role: 'control',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 70,
      damageMultiplier: 1.0,
      specialMechanic: 'five_elem_seal',
    });
    const cursedSeal = makeSkill({
      id: 'cursed_seal',
      name: '天之咒印',
      element: 'seal',
      role: 'support',
      timing: 'opening',
      triggerRate: 100,
      chakraCost: 0,
      specialMechanic: 'cursed_seal',
    });
    const tailedBeastHeart = makeSkill({
      id: 'tailed_beast_heart',
      name: '尾獸之心',
      element: 'seal',
      role: 'support',
      timing: 'pre_attack',
      triggerRate: 100,
      chakraCost: 40,
      specialMechanic: 'tailed_beast_heart',
    });
    const blockedFire = makeSkill({
      id: 'blocked_fire',
      name: '火球',
      element: 'fire',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 50,
      damageMultiplier: 1.5,
    });
    const allowedBody = makeSkill({
      id: 'allowed_body',
      name: '體術重擊',
      element: 'taijutsu',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 0,
      damageMultiplier: 1.4,
    });
    const fiveSealRes = simulateBattle(
      { profile: makeFighter({ speed: 1.0, maxHp: 3000 }), skills: [fiveElemSeal] },
      {
        profile: makeEnemy({ speed: 1.2, maxHp: 3000 }),
        skills: [cursedSeal, tailedBeastHeart, blockedFire, allowedBody],
      },
      { seed: 77, maxTurns: 4 },
    );
    const fiveSealAttacks = fiveSealRes.events.filter(
      (e) => e.type === 'active_skill' && e.skillId === 'five_elem_seal',
    );
    expect(fiveSealAttacks).toHaveLength(1); // 1 successful control/battle!
    expect(fiveSealAttacks[0].damage).toBeGreaterThan(0); // Deals 100% Base Attack damage on hit!
    const sealAppliedEv = fiveSealRes.events.find(
      (e) => e.type === 'status_applied' && e.statusType === 'five_elem_seal',
    )!;
    const sealOnEnemy = sealAppliedEv.enemySnapshot.statuses.find(
      (s) => s.type === 'five_elem_seal',
    )!;
    expect(sealOnEnemy.remainingTurns).toBe(2); // Halved from 5 to 2 by Cursed Seal!
    // Tailed Beast Heart did NOT trigger on Turn 2 because Enemy's only debuff is uncleansable `five_elem_seal`
    expect(
      fiveSealRes.events.some(
        (e) => e.turn === 2 && e.skillId === 'tailed_beast_heart',
      ),
    ).toBe(false);
    // On Turn 2 (while Five Elements Seal is active), Fire skill was blocked so Taijutsu `allowed_body` fired instead!
    expect(
      fiveSealRes.events.some(
        (e) => e.turn === 2 && e.skillId === 'blocked_fire',
      ),
    ).toBe(false);
    expect(
      fiveSealRes.events.some(
        (e) => e.turn === 2 && e.skillId === 'allowed_body',
      ),
    ).toBe(true);

    // 20d. Dead Demon 100% Base Attack damage + 70% outgoing damage reduction, Eight Inner Gates stacking speed, and Medical 3-heal shared cap
    const deadDemon = makeSkill({
      id: 'dead_demon',
      name: '屍鬼封盡',
      element: 'seal',
      role: 'control',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 75,
      damageMultiplier: 1.0,
      specialMechanic: 'dead_demon',
    });
    const eightGates = makeSkill({
      id: 'eight_gates',
      name: '八門遁甲',
      element: 'taijutsu',
      role: 'support',
      timing: 'on_damaged',
      triggerRate: 100,
      chakraCost: 0,
      specialMechanic: 'eight_gates',
    });
    const mysticalPalm = makeSkill({
      id: 'mystical_palm',
      name: '掌仙術',
      element: 'medical',
      role: 'heal',
      timing: 'on_damaged',
      triggerRate: 45,
      chakraCost: 35,
      specialMechanic: 'mystical_palm',
    });
    const preHealing = makeSkill({
      id: 'pre_healing',
      name: '預療術',
      element: 'medical',
      role: 'heal',
      timing: 'on_damaged',
      triggerRate: 55,
      chakraCost: 35,
      specialMechanic: 'pre_healing',
    });

    const gatesAndHealCapRes = simulateBattle(
      {
        profile: makeFighter({ speed: 1.4, maxHp: 6000, maxChakra: 3000, attack: 110 }),
        skills: [deadDemon, eightGates, mysticalPalm, preHealing],
      },
      {
        profile: makeEnemy({ speed: 1.0, maxHp: 6000, attack: 180 }),
        skills: [],
      },
      { seed: 2027, maxTurns: 18 },
    );
    const deadDemonAttacks = gatesAndHealCapRes.events.filter(
      (e) => e.type === 'active_skill' && e.skillId === 'dead_demon',
    );
    expect(deadDemonAttacks).toHaveLength(1); // 1 successful control/battle!
    expect(deadDemonAttacks[0].damage).toBeGreaterThan(0); // Deals 100% Base Attack damage on hit!
    // Enemy's Turn 1 attack (before Dead Demon) vs Enemy's attack right after Dead Demon (-70% outgoing damage!)
    const enemyHitBeforeDeadDemon = gatesAndHealCapRes.events.find(
      (e) => e.turn === 1 && e.actorSide === 'enemy' && e.type === 'normal_attack',
    )!.damage!;
    const enemyHitUnderDeadDemon = gatesAndHealCapRes.events.find(
      (e) =>
        e.id > deadDemonAttacks[0].id &&
        e.actorSide === 'enemy' &&
        e.type === 'normal_attack',
    )!.damage!;
    expect(enemyHitUnderDeadDemon).toBe(
      Math.round(enemyHitBeforeDeadDemon * 0.3),
    );
    // Eight Gates reduced Player's effectiveSpeed below base 1.4!
    expect(gatesAndHealCapRes.finalPlayer.effectiveSpeed).toBeLessThan(1.4);
    // Shared 3-heal cap across Mystical Palm + Pre-Healing!
    const totalMedHeals = gatesAndHealCapRes.events.filter(
      (e) =>
        e.type === 'on_damaged_skill' &&
        (e.skillId === 'mystical_palm' || e.skillId === 'pre_healing'),
    );
    expect(totalMedHeals).toHaveLength(3);
    expect(gatesAndHealCapRes.playerStats.damageDealt).toBe(
      gatesAndHealCapRes.enemyStats.damageTaken,
    );
    expect(gatesAndHealCapRes.enemyStats.damageDealt).toBe(
      gatesAndHealCapRes.playerStats.damageTaken,
    );

    // 20e. Loadout validator handles 0-chakra skills and new authentic timings cleanly
    const authenticLoadoutPool = [
      cursedSeal,
      eightTrigram,
      lotus,
      eightGates,
      mysticalPalm,
      preHealing,
    ];
    const loadoutCheck = validateLoadout(
      authenticLoadoutPool.map((s) => s.id),
      createSkillMap(authenticLoadoutPool),
    );
    expect(loadoutCheck.valid).toBe(true);
    expect(loadoutCheck.totalChakraCost).toBe(70); // Only mysticalPalm (35) + preHealing (35); four 0-chakra skills!
    expect(loadoutCheck.onAttackGuaranteed).toBe(true);
    expect(loadoutCheck.estimatedMetrics.sustainScore).toBeGreaterThan(0);
    expect(loadoutCheck.estimatedMetrics.offenseScore).toBeGreaterThan(0);

    // 20f. Balsam counter ignite, Quickstep + Snared, Puppet 1x/battle 12-turn poison, Assassinate 50% lifesteal + status copy, and Bomb kickback
    const balsam = makeSkill({
      id: 'balsam',
      name: '鳳仙火之術',
      element: 'fire',
      timing: 'on_damaged',
      triggerRate: 100,
      chakraCost: 35,
      specialMechanic: 'balsam',
    });
    const quickstep = makeSkill({
      id: 'quickstep',
      name: '瞬身術',
      element: 'wind',
      timing: 'pre_attack',
      triggerRate: 50,
      chakraCost: 30,
      specialMechanic: 'quickstep',
    });
    const snared = makeSkill({
      id: 'snared',
      name: '網縛',
      element: 'ninjutsu_tool',
      role: 'control',
      timing: 'pre_attack',
      triggerRate: 50,
      chakraCost: 25,
      specialMechanic: 'snared',
    });
    const puppet = makeSkill({
      id: 'puppet',
      name: '傀儡術',
      element: 'ninjutsu_tool',
      timing: 'on_hit',
      triggerRate: 100,
      chakraCost: 35,
      specialMechanic: 'puppet',
    });
    const assassinate = makeSkill({
      id: 'assassinate',
      name: '暗殺術',
      element: 'genjutsu',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 55,
      specialMechanic: 'assassinate',
    });
    const liquorOpen = makeSkill({
      id: 'liquor_20f',
      name: '烈酒',
      element: 'ninjutsu_tool',
      role: 'control',
      timing: 'opening',
      triggerRate: 100,
      chakraCost: 25,
      specialMechanic: 'liquor',
    });

    const toolGenjutsuRes = simulateBattle(
      {
        profile: makeFighter({ speed: 1.0, maxHp: 4000, attack: 200 }),
        skills: [liquorOpen, quickstep, snared, assassinate, puppet],
      },
      {
        profile: makeEnemy({ speed: 1.2, maxHp: 3000, attack: 200 }),
        skills: [balsam],
      },
      { rng: () => 0.2, maxTurns: 3 },
    );
    // Turn 1: Quickstep (or Snared) fires, Assassinate deals damage, Puppet inflicts 12-turn 3% Max HP (90) poison on Enemy; Enemy counters with Balsam!
    const puppetPoisonEvs = toolGenjutsuRes.events.filter(
      (e) =>
        e.type === 'status_applied' &&
        e.targetSide === 'enemy' &&
        e.statusType === 'poison',
    );
    expect(puppetPoisonEvs).toHaveLength(1); // Max 1x/battle even across multiple Puppet hits!
    const enemyPoison = puppetPoisonEvs[0].enemySnapshot.statuses.find(
      (s) => s.type === 'poison',
    )!;
    expect(enemyPoison.remainingTurns).toBe(12);
    expect(enemyPoison.magnitude).toBe(90); // 3% of 3000

    // Turn 3: Player hits poisoned+drunk Enemy with Assassinate -> heals 50% of dealt damage AND copies poison & drunk onto Player!
    const turn3Assassinate = toolGenjutsuRes.events.find(
      (e) => e.turn === 3 && e.skillId === 'assassinate',
    )!;
    expect(turn3Assassinate.heal).toBeGreaterThan(0);
    expect(
      toolGenjutsuRes.finalPlayer.statuses.some((s) => s.type === 'poison'),
    ).toBe(true);
    expect(
      toolGenjutsuRes.finalPlayer.statuses.some((s) => s.type === 'drunk'),
    ).toBe(true);

    // Bomb kickback: on low rng roll (< 11.5% at Turn 1), opponent kicks Bomb back using opponent's Attack!
    const bomb = makeSkill({
      id: 'bomb',
      name: '炸彈',
      element: 'ninjutsu_tool',
      timing: 'on_attack',
      triggerRate: 100,
      chakraCost: 70,
      isRanged: true,
      specialMechanic: 'bomb',
    });
    const bombKickbackRes = simulateBattle(
      { profile: makeFighter({ speed: 1.0, maxHp: 3000, attack: 100 }), skills: [bomb] },
      { profile: makeEnemy({ speed: 2.0, maxHp: 3000, attack: 300 }), skills: [] },
      { rng: () => 0.05, maxTurns: 1 },
    );
    const bombEv = bombKickbackRes.events.find((e) => e.skillId === 'bomb')!;
    expect(bombEv.targetSide).toBe('player'); // Kicked back onto caster!
    expect(bombKickbackRes.finalEnemy.hp).toBe(3000);
    expect(bombKickbackRes.finalPlayer.hp).toBe(3000 - bombEv.damage!);
    expect(bombKickbackRes.playerStats.damageDealt).toBe(
      bombKickbackRes.enemyStats.damageTaken,
    );
    expect(bombKickbackRes.enemyStats.damageDealt).toBe(
      bombKickbackRes.playerStats.damageTaken,
    );
  });
});
