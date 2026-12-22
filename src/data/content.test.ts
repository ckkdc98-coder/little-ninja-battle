import { describe, expect, it } from 'vitest';
import {
  ALL_ELEMENTS,
  ALL_ROLES,
  AUTHENTIC_TIMINGS,
  MAX_LOADOUT_CHAKRA,
  UNLOCKED_SKILL_SLOTS,
} from '../engine/constants';
import { simulateBattle } from '../engine/battleEngine';
import { resolveLoadoutSkills, validateLoadout } from '../engine/loadout';
import type { SpecialMechanicId, StatusEffectType } from '../types/battle';
import {
  ASSET_PATHS,
  SKILL_ICON_SHEET,
  skillIconCss,
  getFighterPortraitSvg,
  getFighterVisualHtml,
  getSkillIconHtml,
  probeGameAssets,
} from './assets';
import { ENEMIES, PLAYER_PROFILE, getEnemyById } from './enemies';
import { DEFAULT_LOADOUT_PAGES, cloneDefaultLoadoutPages } from './presets';
import { SKILL_MAP, SKILLS, getSkillById } from './skills';

const EXPECTED_MECHANICS: readonly SpecialMechanicId[] = [
  'fireball',
  'balsam',
  'bloodboil',
  'sunset',
  'mist_hide',
  'giant_waterfall',
  'crystal_blade',
  'prayer',
  'great_mud_river',
  'detonating_clay',
  'earth_prison',
  'mud_wall',
  'thunderfall',
  'chidori',
  'static_field',
  'flying_thunder_god',
  'quickstep',
  'windstorm_array',
  'gale_palm',
  'rasengan',
  'lotus',
  'great_strength',
  'eight_trigram',
  'eight_gates',
  'puppet',
  'bomb',
  'liquor',
  'snared',
  'tailed_beast_heart',
  'cursed_seal',
  'five_elem_seal',
  'dead_demon',
  'assassinate',
  'substitution',
  'sexy_technique',
  'death_mirage',
  'mystical_palm',
  'pre_healing',
  'chakra_blade',
  'creation_rebirth',
];

describe('skills catalog (src/data/skills.ts)', () => {
  it('contains 40 authentic unique skills covering 10 elements × 4, 4 roles, 8 authentic timings, and all 24 icon tiles', () => {
    expect(SKILLS.length).toBe(40);
    expect(SKILL_MAP.size).toBe(40);

    const ids = new Set(SKILLS.map((s) => s.id));
    expect(ids.size).toBe(SKILLS.length);

    expect(SKILL_ICON_SHEET.cols).toBe(6);
    expect(SKILL_ICON_SHEET.rows).toBe(4);
    const expectedTileCount = SKILL_ICON_SHEET.cols * SKILL_ICON_SHEET.rows;
    expect(expectedTileCount).toBe(24);
    const spriteIndices = new Set(SKILLS.map((s) => s.spriteIndex));
    for (const skill of SKILLS) {
      expect(Number.isInteger(skill.spriteIndex)).toBe(true);
      expect(skill.spriteIndex).toBeGreaterThanOrEqual(0);
      expect(skill.spriteIndex).toBeLessThan(expectedTileCount);
    }
    expect([...spriteIndices].sort((a, b) => a - b)).toEqual(
      Array.from({ length: expectedTileCount }, (_, idx) => idx),
    );

    const elementCounts = new Map<string, number>();
    const roleCounts = new Map<string, number>();
    const timingCounts = new Map<string, number>();
    const mechanics = new Set<SpecialMechanicId>();

    for (const skill of SKILLS) {
      expect(skill.chakraCost).toBeGreaterThanOrEqual(0);
      expect(skill.chakraCost).toBeLessThanOrEqual(150);
      expect(skill.triggerRate).toBeGreaterThanOrEqual(1);
      expect(skill.triggerRate).toBeLessThanOrEqual(100);
      expect(skill.name.trim().length).toBeGreaterThan(0);
      expect((skill.englishName ?? '').trim().length).toBeGreaterThan(0);
      expect(skill.description.trim().length).toBeGreaterThan(0);
      expect(skill.iconEmoji.trim().length).toBeGreaterThan(0);
      expect(skill.specialMechanic).toBeTruthy();
      expect(skill.dataSource).toBe('xxrz_wiki');
      expect(['fandom_wiki', 'guide_8090', 'estimated']).toContain(
        skill.chakraSource,
      );
      if (skill.chakraSource === 'estimated') {
        expect((skill.estimateNote ?? '').trim().length).toBeGreaterThan(0);
      }
      if (skill.wikiDurationSec !== undefined) {
        expect(skill.wikiDurationSec).toBeGreaterThan(0);
        expect((skill.estimateNote ?? '').trim().length).toBeGreaterThan(0);
      }
      mechanics.add(skill.specialMechanic!);
      expect(getSkillById(skill.id)).toBe(skill);

      elementCounts.set(skill.element, (elementCounts.get(skill.element) ?? 0) + 1);
      roleCounts.set(skill.role, (roleCounts.get(skill.role) ?? 0) + 1);
      timingCounts.set(skill.timing, (timingCounts.get(skill.timing) ?? 0) + 1);
    }

    expect(mechanics).toEqual(new Set(EXPECTED_MECHANICS));

    for (const element of ALL_ELEMENTS) {
      expect(elementCounts.get(element)).toBe(4);
    }

    for (const role of ALL_ROLES) {
      expect(roleCounts.get(role) ?? 0).toBeGreaterThanOrEqual(2);
    }

    for (const timing of AUTHENTIC_TIMINGS) {
      expect(timingCounts.get(timing) ?? 0).toBeGreaterThanOrEqual(1);
    }
    expect(timingCounts.size).toBe(AUTHENTIC_TIMINGS.length);

    const onAttackSkills = SKILLS.filter((s) => s.timing === 'on_attack');
    expect(onAttackSkills.length).toBe(12);
    for (const skill of onAttackSkills) {
      expect(skill.triggerRate).toBeGreaterThanOrEqual(15);
      expect(skill.triggerRate).toBeLessThanOrEqual(33);
    }
  });

  it('covers all authentic combat statuses and direct bespoke skill parameters', () => {
    const usedStatuses = new Set<StatusEffectType>();
    for (const skill of SKILLS) {
      for (const s of skill.selfStatuses ?? []) usedStatuses.add(s.type);
      for (const s of skill.targetStatuses ?? []) usedStatuses.add(s.type);
    }

    const requiredStatuses: StatusEffectType[] = [
      'burn',
      'poison',
      'regen',
      'stun',
      'freeze',
      'def_down',
      'slow',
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
    ];
    for (const status of requiredStatuses) {
      expect(usedStatuses.has(status)).toBe(true);
    }

    expect(SKILLS.some((s) => (s.shieldMaxHpRatio ?? 0) > 0)).toBe(true);
    expect(SKILLS.some((s) => (s.healMaxHpRatio ?? 0) > 0)).toBe(true);
    expect(SKILLS.some((s) => (s.healMissingHpRatio ?? 0) > 0)).toBe(true);
    expect(SKILLS.some((s) => (s.lifestealRatio ?? 0) > 0)).toBe(true);
    expect(SKILLS.some((s) => (s.recoilDamageRatio ?? 0) > 0)).toBe(true);
    expect(SKILLS.some((s) => (s.targetMaxHpDamageRatio ?? 0) > 0)).toBe(true);
    expect(SKILLS.some((s) => (s.chakraDrainMaxRatio ?? 0) > 0)).toBe(true);
    expect(SKILLS.some((s) => s.chakraDrainFromTargetMax === true)).toBe(true);
    expect(SKILLS.some((s) => s.chakraDrainSteal === true)).toBe(true);
    expect(SKILLS.some((s) => s.isRanged === true)).toBe(true);
    expect(SKILLS.some((s) => s.isInternalRoll === true)).toBe(true);
    expect(SKILLS.some((s) => s.requiresSelfDebuff === true)).toBe(true);
    expect(SKILLS.some((s) => s.requiresTargetBuff === true)).toBe(true);
  });

  it('includes high-cost skills whose top 10 exceed MAX_LOADOUT_CHAKRA when stacked', () => {
    const highCostSkills = SKILLS.filter((s) => s.chakraCost >= 105);
    expect(highCostSkills.length).toBeGreaterThanOrEqual(6);

    const topTenIds = [...SKILLS]
      .sort((a, b) => b.chakraCost - a.chakraCost)
      .slice(0, UNLOCKED_SKILL_SLOTS)
      .map((s) => s.id);

    const validation = validateLoadout(topTenIds, SKILL_MAP);
    expect(validation.totalChakraCost).toBeGreaterThan(MAX_LOADOUT_CHAKRA);
    expect(validation.isOverBudget).toBe(true);
    expect(validation.valid).toBe(false);
  });
});

describe('player and enemy profiles (src/data/enemies.ts)', () => {
  it('defines a properly scaled player profile and 3 distinct difficulty-tiered enemies', () => {
    expect(PLAYER_PROFILE.avatarKey).toBe('hero');
    expect(PLAYER_PROFILE.maxHp).toBe(1600);
    expect(PLAYER_PROFILE.maxChakra).toBe(1700);
    expect(PLAYER_PROFILE.attack).toBe(168);
    expect(PLAYER_PROFILE.defense).toBe(42);
    expect(PLAYER_PROFILE.speed).toBe(1.25);

    expect(ENEMIES.length).toBeGreaterThanOrEqual(3);
    expect(new Set(ENEMIES.map((e) => e.difficulty))).toEqual(
      new Set(['easy', 'medium', 'hard']),
    );

    const loadoutSignatures = new Set<string>();
    for (const enemy of ENEMIES) {
      expect(enemy.avatarKey).toBe('enemy');
      expect(enemy.skillIds.length).toBeGreaterThanOrEqual(5);
      expect(enemy.skillIds.length).toBeLessThanOrEqual(UNLOCKED_SKILL_SLOTS);
      for (const skillId of enemy.skillIds) {
        expect(SKILL_MAP.has(skillId)).toBe(true);
      }
      const enemyValidation = validateLoadout(enemy.skillIds, SKILL_MAP);
      expect(enemyValidation.valid).toBe(true);
      expect(enemyValidation.totalChakraCost).toBeLessThanOrEqual(
        MAX_LOADOUT_CHAKRA,
      );
      loadoutSignatures.add([...enemy.skillIds].sort().join(','));
      expect(getEnemyById(enemy.id)).toBe(enemy);
    }
    expect(loadoutSignatures.size).toBe(ENEMIES.length);
    expect(getEnemyById('non-existent-enemy')).toBe(ENEMIES[0]);

    const easyValidation = validateLoadout(ENEMIES[0].skillIds, SKILL_MAP);
    const hardValidation = validateLoadout(ENEMIES[2].skillIds, SKILL_MAP);
    expect(easyValidation.onAttackGuaranteed).toBe(false);
    expect(hardValidation.onAttackGuaranteed).toBe(true);
  });
});

describe('preset loadout pages (src/data/presets.ts)', () => {
  it('provides 3 valid preset pages with expected strategic profiles and safe cloning', () => {
    expect(DEFAULT_LOADOUT_PAGES).toHaveLength(3);
    expect(DEFAULT_LOADOUT_PAGES.map((p) => p.id)).toEqual([1, 2, 3]);

    const [page1, page2, page3] = DEFAULT_LOADOUT_PAGES;
    const v1 = validateLoadout(page1.skillIds, SKILL_MAP);
    const v2 = validateLoadout(page2.skillIds, SKILL_MAP);
    const v3 = validateLoadout(page3.skillIds, SKILL_MAP);

    for (const validation of [v1, v2, v3]) {
      expect(validation.valid).toBe(true);
      expect(validation.isOverBudget).toBe(false);
      expect(validation.totalChakraCost).toBeLessThanOrEqual(MAX_LOADOUT_CHAKRA);
    }

    expect(v1.onAttackGuaranteed).toBe(true);
    expect(v1.onAttackTotalRate).toBeGreaterThanOrEqual(100);

    const activeTimingsPage2 = v2.timingBreakdown.filter((t) => t.skillCount > 0);
    expect(activeTimingsPage2.length).toBeGreaterThanOrEqual(5);

    const activeTimingsPage3 = v3.timingBreakdown.filter((t) => t.skillCount > 0);
    expect(activeTimingsPage3.some((t) => t.timing === 'before_hit')).toBe(true);
    expect(activeTimingsPage3.some((t) => t.timing === 'on_damaged')).toBe(true);
    expect(activeTimingsPage3.some((t) => t.timing === 'on_death')).toBe(true);

    const originalPage1Length = DEFAULT_LOADOUT_PAGES[0].skillIds.length;
    expect(originalPage1Length).toBeGreaterThanOrEqual(6);
    const cloned = cloneDefaultLoadoutPages();
    expect(cloned).toEqual(DEFAULT_LOADOUT_PAGES);
    cloned[0].skillIds.pop();
    expect(DEFAULT_LOADOUT_PAGES[0].skillIds).toHaveLength(originalPage1Length);
  });
});

describe('assets fallback helper (src/data/assets.ts)', () => {
  it('probes safely in Node and renders sprite or fallback visuals cleanly', async () => {
    const availability = await probeGameAssets();
    expect(availability).toEqual({
      hero: false,
      enemy: false,
      battleBackground: false,
      skillIcons: false,
    });

    const sampleSkill = SKILLS[7];
    const badge = getSkillIconHtml(sampleSkill, availability);
    expect(badge).toContain('skill-icon-sprite');
    expect(badge).toContain('skill-icons2.jpg');
    expect(badge).not.toContain(sampleSkill.iconEmoji);

    const tilePositions = new Set<string>();
    for (const skill of SKILLS) {
      const css = skillIconCss(skill.spriteIndex);
      expect(css).toContain('background-size:659.542% 439.695%');
      tilePositions.add(css.match(/background-position:([^;]+);/)![1]);
    }
    expect(tilePositions.size).toBe(24);

    expect(getFighterPortraitSvg('player')).toContain('<svg');
    expect(getFighterPortraitSvg('enemy', '#ef4444')).toContain('<svg');

    const heroImg = getFighterVisualHtml('player', PLAYER_PROFILE.name, {
      ...availability,
      hero: true,
    });
    expect(heroImg).toContain(`<img src="${ASSET_PATHS.hero}"`);
    expect(heroImg).toContain('fighter-avatar-img');
    expect(heroImg).not.toContain('is-cutout');

    const heroCutoutStage = getFighterVisualHtml(
      'player',
      PLAYER_PROFILE.name,
      {
        ...availability,
        hero: true,
        heroCutoutUrl: 'data:image/png;base64,HERO_CUTOUT',
      },
      undefined,
      'stage',
    );
    expect(heroCutoutStage).toContain(
      '<img src="data:image/png;base64,HERO_CUTOUT"',
    );
    expect(heroCutoutStage).toContain('fighter-stage-sprite');
    expect(heroCutoutStage).toContain('is-cutout');

    const enemyCutoutAvatar = getFighterVisualHtml(
      'enemy',
      ENEMIES[0].name,
      {
        ...availability,
        enemy: true,
        enemyCutoutUrl: 'data:image/png;base64,ENEMY_CUTOUT',
      },
      ENEMIES[0].accentColor,
      'avatar',
    );
    expect(enemyCutoutAvatar).toContain(
      '<img src="data:image/png;base64,ENEMY_CUTOUT"',
    );
    expect(enemyCutoutAvatar).toContain('fighter-avatar-img');
    expect(enemyCutoutAvatar).toContain('is-cutout');

    const enemyRawStage = getFighterVisualHtml(
      'enemy',
      ENEMIES[0].name,
      {
        ...availability,
        enemy: true,
      },
      ENEMIES[0].accentColor,
      'stage',
    );
    expect(enemyRawStage).toContain(`<img src="${ASSET_PATHS.enemy}"`);
    expect(enemyRawStage).toContain('fighter-stage-sprite');
    expect(enemyRawStage).not.toContain('is-cutout');

    const enemyFallback = getFighterVisualHtml(
      'enemy',
      ENEMIES[0].name,
      availability,
      ENEMIES[0].accentColor,
    );
    expect(enemyFallback).toContain('<svg');

    const heroStageFallback = getFighterVisualHtml(
      'player',
      PLAYER_PROFILE.name,
      availability,
      '#38bdf8',
      'stage',
    );
    expect(heroStageFallback).toContain('<svg');
  });

  it('uses distinct SVG gradient IDs with matching url(#...) refs for each accent color', () => {
    const svgs = [
      getFighterPortraitSvg('enemy', '#10b981'),
      getFighterPortraitSvg('enemy', '#3b82f6'),
      getFighterPortraitSvg('enemy', '#ef4444'),
      getFighterPortraitSvg('player', '#38bdf8'),
      getFighterPortraitSvg('player', '#ef4444'),
    ];

    const seenIds = new Set<string>();
    for (const svg of svgs) {
      const defIds = [...svg.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
      expect(defIds).toHaveLength(4);

      const defIdSet = new Set(defIds);
      expect(defIdSet.size).toBe(defIds.length);
      for (const id of defIds) {
        expect(seenIds.has(id)).toBe(false);
        seenIds.add(id);
      }

      const refIds = [...svg.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]);
      expect(refIds.length).toBeGreaterThanOrEqual(4);
      for (const refId of refIds) {
        expect(defIdSet.has(refId)).toBe(true);
      }
    }

    expect(seenIds.size).toBe(20);
  });
});

describe('battle integration with real content', () => {
  it('simulates all 9 preset x enemy matchups with consistent stats and distinct signatures', () => {
    const matchupSignatures = new Set<string>();

    for (const page of DEFAULT_LOADOUT_PAGES) {
      const playerSkills = resolveLoadoutSkills(page.skillIds, SKILL_MAP);

      for (const enemy of ENEMIES) {
        const enemySkills = resolveLoadoutSkills(enemy.skillIds, SKILL_MAP);
        const result = simulateBattle(
          { profile: PLAYER_PROFILE, skills: playerSkills },
          { profile: enemy, skills: enemySkills },
          { seed: 20261219 + page.id * 100 },
        );

        expect(['player', 'enemy', 'draw']).toContain(result.winner);
        expect(['ko', 'timeout']).toContain(result.endReason);
        expect(result.totalTurns).toBeGreaterThanOrEqual(1);
        expect(result.events.some((e) => /^\[第\d+回合\]/.test(e.log))).toBe(true);
        expect(result.playerStats.damageDealt).toBe(result.enemyStats.damageTaken);
        expect(result.enemyStats.damageDealt).toBe(result.playerStats.damageTaken);

        matchupSignatures.add(
          `${result.winner}:${result.totalTurns}:${result.playerStats.damageDealt}:${result.enemyStats.damageDealt}:${result.finalPlayer.hp}:${result.finalEnemy.hp}`,
        );
      }
    }

    expect(matchupSignatures.size).toBe(9);
  });

  it('produces observably different triggered skills and outcomes across presets on the same seed', () => {
    const enemy = ENEMIES[0];
    const enemySkills = resolveLoadoutSkills(enemy.skillIds, SKILL_MAP);
    const fixedSeed = 424242;

    const results = DEFAULT_LOADOUT_PAGES.map((page) =>
      simulateBattle(
        {
          profile: PLAYER_PROFILE,
          skills: resolveLoadoutSkills(page.skillIds, SKILL_MAP),
        },
        { profile: enemy, skills: enemySkills },
        { seed: fixedSeed },
      ),
    );

    const triggeredSkillSets = results.map((res) =>
      [
        ...new Set(
          res.events
            .filter((e) => e.actorSide === 'player' && e.skillId)
            .map((e) => e.skillId!),
        ),
      ]
        .sort()
        .join(','),
    );

    expect(new Set(triggeredSkillSets).size).toBe(3);

    const outcomeSignatures = results.map(
      (res) =>
        `${res.winner}:${res.totalTurns}:${res.playerStats.damageDealt}:${res.finalPlayer.hp}:${res.finalEnemy.hp}`,
    );
    expect(new Set(outcomeSignatures).size).toBe(3);
  });
});
