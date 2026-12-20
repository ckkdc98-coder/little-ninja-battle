import { describe, expect, it } from 'vitest';
import type { FighterProfile, SkillDefinition } from '../types/battle';
import {
  computeUpcomingTimeline,
  simulateBattle,
} from './battleEngine';
import {
  ALL_ELEMENTS,
  ALL_ROLES,
  ALL_TIMINGS,
  BASE_CRIT_MULTIPLIER,
  MAX_BATTLE_TURNS,
  MAX_LOADOUT_CHAKRA,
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

  it('10. KO victory/defeat detection, damageDealt === damageTaken stats consistency, and 60-turn timeout HP% win/loss rule', () => {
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
    expect(ALL_TIMINGS).toHaveLength(10);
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
});
