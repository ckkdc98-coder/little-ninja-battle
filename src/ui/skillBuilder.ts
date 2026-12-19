import type {
  ElementType,
  LoadoutPage,
  SkillDefinition,
  SkillRole,
  TriggerTiming,
} from '../types/battle';
import type { AssetAvailability } from '../data/assets';
import { getFighterVisualHtml, getSkillIconHtml } from '../data/assets';
import { ENEMIES, PLAYER_PROFILE } from '../data/enemies';
import { SKILL_MAP, SKILLS } from '../data/skills';
import {
  ALL_ELEMENTS,
  ALL_ROLES,
  ALL_TIMINGS,
  ELEMENT_META,
  ROLE_META,
  TIMING_META,
  TOTAL_SKILL_SLOTS,
  UNLOCKED_SKILL_SLOTS,
} from '../engine/constants';
import { validateLoadout } from '../engine/loadout';

export interface SkillBuilderOptions {
  pages: LoadoutPage[];
  activePageIndex: number;
  selectedEnemyId: string;
  assets: AssetAvailability;
  onSelectPage: (pageIndex: number) => void;
  onToggleSkill: (skillId: string) => void;
  onClearPage: () => void;
  onResetPage: () => void;
  onSelectEnemy: (enemyId: string) => void;
  onStartBattle: () => void;
}

const PAGE_TAB_SHORT_LABELS = ['配置一', '配置二', '配置三'] as const;
const SLOT_FULL_MESSAGE =
  '6 格開放槽位已滿，請先點擊上方已裝備技能卸下！';

interface BuilderUiState {
  timingFilter: TriggerTiming | 'all';
  roleFilter: SkillRole | 'all';
  elementFilter: ElementType | 'all';
  inspectedSkillId: string;
  slotFullNotice: string | null;
  timingScrollLeft: number;
  roleScrollLeft: number;
}

const uiState: BuilderUiState = {
  timingFilter: 'all',
  roleFilter: 'all',
  elementFilter: 'all',
  inspectedSkillId: SKILLS[0]?.id ?? '',
  slotFullNotice: null,
  timingScrollLeft: 0,
  roleScrollLeft: 0,
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getSafeColor(color: string | undefined, fallback = '#38bdf8'): string {
  if (!color) return fallback;
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(color) ? color : fallback;
}

function getPageSubtitle(name: string): string {
  const parts = name.split('・');
  return parts.length > 1 ? parts.slice(1).join('・') : '';
}

function getFilteredSkills(): SkillDefinition[] {
  return SKILLS.filter((skill) => {
    if (uiState.timingFilter !== 'all' && skill.timing !== uiState.timingFilter) {
      return false;
    }
    if (uiState.roleFilter !== 'all' && skill.role !== uiState.roleFilter) {
      return false;
    }
    if (
      uiState.elementFilter !== 'all' &&
      skill.element !== uiState.elementFilter
    ) {
      return false;
    }
    return true;
  });
}

function renderSkillStatBadges(skill: SkillDefinition): string {
  const badges: string[] = [];

  badges.push(
    `<span class="inspector-stat stat-rate">觸發 <strong>${skill.triggerRate}%</strong></span>`,
  );
  badges.push(
    `<span class="inspector-stat stat-cp">消耗 <strong>${skill.chakraCost} CP</strong></span>`,
  );

  if (skill.cooldown && skill.cooldown > 0) {
    badges.push(
      `<span class="inspector-stat">冷卻 <strong>${skill.cooldown} 回合</strong></span>`,
    );
  }
  if (skill.maxUsesPerBattle && skill.maxUsesPerBattle > 0) {
    badges.push(
      `<span class="inspector-stat">上限 <strong>${skill.maxUsesPerBattle} 次/場</strong></span>`,
    );
  }
  if (skill.hpThresholdPercent && skill.hpThresholdPercent > 0) {
    badges.push(
      `<span class="inspector-stat stat-warn">門檻 <strong>≤${skill.hpThresholdPercent}% HP</strong></span>`,
    );
  }
  if (skill.damageMultiplier && skill.damageMultiplier > 0) {
    badges.push(
      `<span class="inspector-stat stat-atk">傷害 <strong>${Math.round(skill.damageMultiplier * 100)}%</strong></span>`,
    );
  }
  if (skill.guaranteedHit) {
    badges.push(`<span class="inspector-stat stat-rate">必中</span>`);
  }
  if (skill.bonusCritRate && skill.bonusCritRate > 0) {
    badges.push(
      `<span class="inspector-stat stat-crit">暴率 <strong>+${skill.bonusCritRate}%</strong></span>`,
    );
  }
  if (skill.bonusCritMultiplier && skill.bonusCritMultiplier > 0) {
    badges.push(
      `<span class="inspector-stat stat-crit">暴傷 <strong>+${Math.round(skill.bonusCritMultiplier * 100)}%</strong></span>`,
    );
  }
  if (skill.shieldAmount || skill.shieldMaxHpRatio) {
    const parts: string[] = [];
    if (skill.shieldAmount) parts.push(`${skill.shieldAmount}`);
    if (skill.shieldMaxHpRatio) {
      parts.push(`${Math.round(skill.shieldMaxHpRatio * 100)}%HP`);
    }
    badges.push(
      `<span class="inspector-stat stat-cp">護盾 <strong>${parts.join('+')}</strong></span>`,
    );
  }
  if (skill.healAmount || skill.healMaxHpRatio) {
    const parts: string[] = [];
    if (skill.healAmount) parts.push(`${skill.healAmount}`);
    if (skill.healMaxHpRatio) {
      parts.push(`${Math.round(skill.healMaxHpRatio * 100)}%HP`);
    }
    badges.push(
      `<span class="inspector-stat stat-heal">回復 <strong>${parts.join('+')}</strong></span>`,
    );
  }
  if (skill.chakraRestore && skill.chakraRestore > 0) {
    badges.push(
      `<span class="inspector-stat stat-cp">回查 <strong>+${skill.chakraRestore}</strong></span>`,
    );
  }
  if (skill.chakraDrain && skill.chakraDrain > 0) {
    badges.push(
      `<span class="inspector-stat stat-seal">吸查 <strong>-${skill.chakraDrain}</strong></span>`,
    );
  }
  if (skill.cleanseDebuffs) {
    badges.push(`<span class="inspector-stat stat-heal">淨化負面</span>`);
  }

  return badges.join('');
}

function renderInspectorInner(
  skill: SkillDefinition,
  equippedSet: ReadonlySet<string>,
  isFull: boolean,
  assets: AssetAvailability,
): string {
  const elMeta = ELEMENT_META[skill.element];
  const roleMeta = ROLE_META[skill.role];
  const timingMeta = TIMING_META[skill.timing];
  const isEquipped = equippedSet.has(skill.id);
  const elColor = getSafeColor(elMeta.color);
  const timingColor = getSafeColor(timingMeta.color);
  const roleColor = getSafeColor(roleMeta.color);

  const actionLabel = isEquipped
    ? '卸下技能'
    : isFull
      ? '槽位已滿 (6/6)'
      : '裝備技能';
  const actionClass = isEquipped
    ? 'inspector-action-btn is-unequip'
    : isFull
      ? 'inspector-action-btn is-full'
      : 'inspector-action-btn is-equip';

  return `
    <div class="inspector-head">
      <div class="inspector-icon-wrap">
        ${getSkillIconHtml(skill, assets, 'skill-icon-lg')}
      </div>
      <div class="inspector-title-col">
        <div class="inspector-title-row">
          <h3 class="inspector-name">${escapeHtml(skill.name)}</h3>
          ${isEquipped ? '<span class="equipped-chip">已裝備</span>' : ''}
        </div>
        <div class="inspector-tags">
          <span class="meta-tag" style="--tag-color:${elColor}">${elMeta.emoji} ${escapeHtml(elMeta.label)}</span>
          <span class="meta-tag" style="--tag-color:${roleColor}">${roleMeta.emoji} ${escapeHtml(roleMeta.label)}</span>
          <span class="meta-tag" style="--tag-color:${timingColor}">${timingMeta.emoji} ${escapeHtml(timingMeta.label)}</span>
        </div>
      </div>
    </div>
    <p class="inspector-timing-rule">
      <strong>時機規則：</strong>${escapeHtml(timingMeta.description)}
    </p>
    <div class="inspector-stats-row">
      ${renderSkillStatBadges(skill)}
    </div>
    <p class="inspector-desc">${escapeHtml(skill.description)}</p>
    <button
      type="button"
      class="${actionClass}"
      data-action="inspector-toggle"
      data-skill-id="${escapeHtml(skill.id)}"
      aria-label="${escapeHtml(actionLabel)} ${escapeHtml(skill.name)}"
    >
      ${escapeHtml(actionLabel)}
    </button>
  `;
}

function getSelectedEnemy(selectedEnemyId: string) {
  return ENEMIES.find((enemy) => enemy.id === selectedEnemyId) ?? ENEMIES[0];
}

export function renderSkillBuilder(
  container: HTMLElement,
  options: SkillBuilderOptions,
): void {
  const { pages, activePageIndex, selectedEnemyId, assets } = options;
  const safePageIndex =
    activePageIndex >= 0 && activePageIndex < pages.length ? activePageIndex : 0;
  const activePage = pages[safePageIndex] ?? {
    id: 1,
    name: '配置一',
    description: '',
    skillIds: [],
  };

  if (activePage.skillIds.length < UNLOCKED_SKILL_SLOTS) {
    uiState.slotFullNotice = null;
  }

  const equippedIds = activePage.skillIds;
  const equippedSet = new Set(equippedIds);
  const isSlotsFull = equippedIds.length >= UNLOCKED_SKILL_SLOTS;
  const validation = validateLoadout(equippedIds, SKILL_MAP);
  const selectedEnemy = getSelectedEnemy(selectedEnemyId);

  const filteredSkills = getFilteredSkills();
  const inspectedSkill =
    SKILL_MAP.get(uiState.inspectedSkillId) ?? filteredSkills[0] ?? SKILLS[0];

  const hasActiveFilter =
    uiState.timingFilter !== 'all' ||
    uiState.roleFilter !== 'all' ||
    uiState.elementFilter !== 'all';

  const chakraPercent =
    validation.maxChakraBudget > 0
      ? Math.round((validation.totalChakraCost / validation.maxChakraBudget) * 100)
      : 0;
  const chakraBarWidth = Math.min(100, Math.max(0, chakraPercent));
  const chakraStateClass = validation.isOverBudget
    ? 'is-over'
    : chakraPercent >= 88
      ? 'is-near'
      : 'is-ok';

  const onAttackRemaining = Math.max(0, 100 - validation.onAttackTotalRate);
  const onAttackBarWidth = Math.min(100, Math.max(0, validation.onAttackTotalRate));

  const disabledReason = validation.valid
    ? ''
    : validation.isOverBudget
      ? `查克拉超支（${validation.totalChakraCost}/${validation.maxChakraBudget}），請調整後再開戰`
      : validation.errors[0] ?? '配置無效，請檢查技能槽';

  const rerender = (): void => {
    renderSkillBuilder(container, options);
  };

  const handleSkillToggle = (skillId: string): void => {
    uiState.inspectedSkillId = skillId;
    if (equippedSet.has(skillId)) {
      uiState.slotFullNotice = null;
      options.onToggleSkill(skillId);
      return;
    }
    if (equippedIds.length >= UNLOCKED_SKILL_SLOTS) {
      uiState.slotFullNotice = SLOT_FULL_MESSAGE;
      rerender();
      const noticeEl = container.querySelector<HTMLElement>('.slot-full-notice');
      noticeEl?.classList.remove('is-pulse');
      if (noticeEl) {
        void noticeEl.offsetWidth;
        noticeEl.classList.add('is-pulse');
      }
      return;
    }
    uiState.slotFullNotice = null;
    options.onToggleSkill(skillId);
  };

  // --- Tabs HTML ---
  const tabsHtml = pages
    .map((page, index) => {
      const isActive = index === safePageIndex;
      const tabValidation = validateLoadout(page.skillIds, SKILL_MAP);
      const tabTitle = PAGE_TAB_SHORT_LABELS[index] ?? `配置 ${index + 1}`;
      const tabSub = getPageSubtitle(page.name);
      const budgetClass = tabValidation.isOverBudget ? 'is-over' : '';
      return `
        <button
          type="button"
          class="page-tab ${isActive ? 'is-active' : ''}"
          role="tab"
          aria-selected="${isActive ? 'true' : 'false'}"
          data-action="select-page"
          data-page-index="${index}"
        >
          <span class="page-tab-title">${escapeHtml(tabTitle)}</span>
          ${tabSub ? `<span class="page-tab-sub">${escapeHtml(tabSub)}</span>` : ''}
          <span class="page-tab-meta ${budgetClass}">
            ${tabValidation.equippedCount}/${UNLOCKED_SKILL_SLOTS} 技 · ${tabValidation.totalChakraCost}/${tabValidation.maxChakraBudget}
          </span>
        </button>
      `;
    })
    .join('');

  // --- 10 Skill Slots HTML (6 unlocked + 4 locked) ---
  const slotsHtml: string[] = [];
  for (let i = 0; i < TOTAL_SKILL_SLOTS; i += 1) {
    if (i < UNLOCKED_SKILL_SLOTS) {
      const skillId = equippedIds[i];
      const skill = skillId ? SKILL_MAP.get(skillId) : undefined;
      if (skill) {
        const timingMeta = TIMING_META[skill.timing];
        const elColor = getSafeColor(ELEMENT_META[skill.element].color);
        slotsHtml.push(`
          <button
            type="button"
            class="skill-slot is-equipped"
            data-action="unequip-slot"
            data-skill-id="${escapeHtml(skill.id)}"
            title="點擊卸下「${escapeHtml(skill.name)}」"
            aria-label="槽位 ${i + 1}：${escapeHtml(skill.name)}，點擊卸下"
            style="--el-color:${elColor}"
          >
            <span class="slot-index">#${i + 1}</span>
            <span class="slot-remove-hint" aria-hidden="true">×</span>
            <div class="slot-icon-row">
              ${getSkillIconHtml(skill, assets, 'skill-icon-sm')}
            </div>
            <div class="slot-name">${escapeHtml(skill.name)}</div>
            <div class="slot-timing" style="--tag-color:${getSafeColor(timingMeta.color)}">
              ${timingMeta.emoji} ${escapeHtml(timingMeta.label)}
            </div>
            <div class="slot-numbers">
              <span class="slot-rate">${skill.triggerRate}%</span>
              <span class="slot-cp">${skill.chakraCost}CP</span>
            </div>
          </button>
        `);
      } else {
        slotsHtml.push(`
          <div class="skill-slot is-empty" aria-label="槽位 ${i + 1}：空槽">
            <span class="slot-index">#${i + 1}</span>
            <span class="slot-empty-icon" aria-hidden="true">＋</span>
            <span class="slot-empty-label">空槽</span>
          </div>
        `);
      }
    } else {
      slotsHtml.push(`
        <div
          class="skill-slot is-locked"
          role="button"
          aria-disabled="true"
          tabindex="-1"
          title="Demo 開放 6 槽"
          aria-label="槽位 ${i + 1}：未解鎖（Demo 開放 6 槽）"
        >
          <span class="slot-index">#${i + 1}</span>
          <span class="slot-lock-icon" aria-hidden="true">🔒</span>
          <span class="slot-lock-label">未解鎖</span>
        </div>
      `);
    }
  }

  // --- Timing Breakdown Rows ---
  const timingBreakdownHtml = validation.timingBreakdown
    .map((entry) => {
      const meta = TIMING_META[entry.timing];
      const barWidth = Math.min(100, Math.max(0, entry.totalTriggerRate));
      const color = getSafeColor(meta.color);
      const isOnAttack = entry.timing === 'on_attack';
      const rowClasses = [
        'timing-row',
        isOnAttack ? 'is-on-attack-row' : '',
        entry.isGuaranteed ? 'is-guaranteed' : '',
      ]
        .filter(Boolean)
        .join(' ');
      return `
        <div class="${rowClasses}" style="--timing-color:${color}">
          <div class="timing-row-top">
            <span class="timing-row-name">
              <span class="timing-emoji">${meta.emoji}</span>
              <span>${escapeHtml(meta.label)}</span>
              <span class="timing-count">${entry.skillCount} 招</span>
            </span>
            <span class="timing-row-stats">
              <span class="timing-rate ${entry.isGuaranteed ? 'is-guaranteed' : ''}">
                ${entry.totalTriggerRate}%${entry.isGuaranteed ? ' ✓' : ''}
              </span>
              <span class="timing-cp">${entry.totalChakraCost} CP</span>
            </span>
          </div>
          <div class="timing-mini-bar">
            <div class="timing-mini-fill" style="width:${barWidth}%"></div>
          </div>
        </div>
      `;
    })
    .join('');

  // --- Covered Element Badges ---
  const elementsHtml =
    validation.estimatedMetrics.elements.length > 0
      ? validation.estimatedMetrics.elements
          .map((el) => {
            const meta = ELEMENT_META[el];
            return `<span class="element-chip" style="--tag-color:${getSafeColor(meta.color)}">${meta.emoji} ${escapeHtml(meta.label)}</span>`;
          })
          .join('')
      : '<span class="element-empty">尚未涵蓋元素</span>';

  // --- Filter Pills ---
  const timingPillsHtml = [
    `<button type="button" class="filter-pill ${uiState.timingFilter === 'all' ? 'is-active' : ''}" data-action="filter-timing" data-value="all">全部時機</button>`,
    ...ALL_TIMINGS.map((timing) => {
      const meta = TIMING_META[timing];
      const active = uiState.timingFilter === timing;
      return `<button type="button" class="filter-pill ${active ? 'is-active' : ''}" data-action="filter-timing" data-value="${timing}" style="--pill-accent:${getSafeColor(meta.color)}">${meta.emoji} ${escapeHtml(meta.label)}</button>`;
    }),
  ].join('');

  const rolePillsHtml = [
    `<button type="button" class="filter-pill ${uiState.roleFilter === 'all' ? 'is-active' : ''}" data-action="filter-role" data-value="all">全部職能</button>`,
    ...ALL_ROLES.map((role) => {
      const meta = ROLE_META[role];
      const active = uiState.roleFilter === role;
      return `<button type="button" class="filter-pill ${active ? 'is-active' : ''}" data-action="filter-role" data-value="${role}" style="--pill-accent:${getSafeColor(meta.color)}">${meta.emoji} ${escapeHtml(meta.label)}</button>`;
    }),
  ].join('');

  const elementOptionsHtml = [
    `<option value="all" ${uiState.elementFilter === 'all' ? 'selected' : ''}>全部元素 (10)</option>`,
    ...ALL_ELEMENTS.map((element) => {
      const meta = ELEMENT_META[element];
      const selected = uiState.elementFilter === element ? 'selected' : '';
      return `<option value="${element}" ${selected}>${meta.emoji} ${escapeHtml(meta.label)}</option>`;
    }),
  ].join('');

  // --- Skill Pool Icon Tiles ---
  const skillTilesHtml =
    filteredSkills.length > 0
      ? filteredSkills
          .map((skill) => {
            const isEquipped = equippedSet.has(skill.id);
            const isInspected = inspectedSkill?.id === skill.id;
            const elMeta = ELEMENT_META[skill.element];
            const timingMeta = TIMING_META[skill.timing];
            const roleMeta = ROLE_META[skill.role];
            const classes = [
              'skill-tile',
              isEquipped ? 'is-equipped' : '',
              isInspected ? 'is-inspected' : '',
              !isEquipped && isSlotsFull ? 'is-slot-full' : '',
            ]
              .filter(Boolean)
              .join(' ');
            return `
              <button
                type="button"
                class="${classes}"
                data-action="toggle-skill"
                data-skill-id="${escapeHtml(skill.id)}"
                aria-pressed="${isEquipped ? 'true' : 'false'}"
                style="--el-color:${getSafeColor(elMeta.color)}"
              >
                <div class="tile-top-row">
                  <span class="tile-role-badge" title="${escapeHtml(roleMeta.label)}">${roleMeta.emoji}</span>
                  ${isEquipped ? '<span class="tile-equipped-pill">已裝</span>' : `<span class="tile-el-badge">${elMeta.emoji}</span>`}
                </div>
                <div class="tile-icon-wrap">
                  ${getSkillIconHtml(skill, assets, 'skill-icon-md')}
                </div>
                <div class="tile-name">${escapeHtml(skill.name)}</div>
                <div class="tile-timing" style="--tag-color:${getSafeColor(timingMeta.color)}">
                  ${timingMeta.emoji} ${escapeHtml(timingMeta.label)}
                </div>
                <div class="tile-stats-row">
                  <span class="tile-rate">${skill.triggerRate}%</span>
                  <span class="tile-cp">${skill.chakraCost}CP</span>
                </div>
              </button>
            `;
          })
          .join('')
      : `<div class="skill-pool-empty">目前篩選條件下無符合技能，請切換或重設篩選條件。</div>`;

  // --- Enemy Selector Cards ---
  const enemiesHtml = ENEMIES.map((enemy) => {
    const isSelected = enemy.id === selectedEnemy.id;
    const accent = getSafeColor(enemy.accentColor, '#ef4444');
    const enemySkillTags = enemy.skillIds
      .map((id) => SKILL_MAP.get(id))
      .filter((s): s is SkillDefinition => Boolean(s))
      .map((skill) => {
        const tMeta = TIMING_META[skill.timing];
        return `<span class="enemy-skill-tag" title="${escapeHtml(skill.description)}">
          <span class="enemy-skill-name">${escapeHtml(skill.name)}</span>
          <span class="enemy-skill-meta">${tMeta.emoji}${escapeHtml(tMeta.label)} · ${skill.triggerRate}%</span>
        </span>`;
      })
      .join('');

    return `
      <button
        type="button"
        class="enemy-card ${isSelected ? 'is-selected' : ''}"
        data-action="select-enemy"
        data-enemy-id="${escapeHtml(enemy.id)}"
        aria-pressed="${isSelected ? 'true' : 'false'}"
        style="--enemy-accent:${accent}"
      >
        <div class="enemy-card-head">
          <div class="enemy-avatar">
            ${getFighterVisualHtml('enemy', enemy.name, assets, enemy.accentColor)}
          </div>
          <div class="enemy-head-info">
            <div class="enemy-title-row">
              <span class="enemy-diff-badge">${escapeHtml(enemy.difficultyLabel)}</span>
              ${isSelected ? '<span class="enemy-selected-pill">已選對手</span>' : ''}
            </div>
            <div class="enemy-name">${escapeHtml(enemy.difficultyLabel)}・${escapeHtml(enemy.name)}</div>
            <div class="enemy-subtitle">${escapeHtml(enemy.title)}</div>
          </div>
        </div>
        <div class="enemy-stats-strip">
          <span>HP <strong>${enemy.maxHp}</strong></span>
          <span>CP <strong>${enemy.maxChakra}</strong></span>
          <span>攻 <strong>${enemy.attack}</strong></span>
          <span>防 <strong>${enemy.defense}</strong></span>
          <span>速 <strong>${enemy.speed.toFixed(2)}</strong></span>
        </div>
        <p class="enemy-tagline">${escapeHtml(enemy.tagline)}</p>
        <div class="enemy-skills-list">
          ${enemySkillTags}
        </div>
      </button>
    `;
  }).join('');

  // --- Full Builder Shell ---
  container.innerHTML = `
    <div class="builder-screen">
      <header class="builder-hero">
        <div class="hero-brand">
          <div class="hero-kicker">SHINOBI TRIGGER COMBO DEMO</div>
          <h1 class="hero-title">小小忍者 · 忍術配置</h1>
          <p class="hero-subtitle">組建觸發條件組合 · 全自動速度軸對決</p>
        </div>
        <div class="hero-profile-strip">
          <div class="hero-avatar">
            ${getFighterVisualHtml('player', PLAYER_PROFILE.name, assets)}
          </div>
          <div class="hero-profile-info">
            <div class="hero-profile-name-row">
              <span class="hero-profile-name">${escapeHtml(PLAYER_PROFILE.name)}</span>
              <span class="hero-profile-title">${escapeHtml(PLAYER_PROFILE.title)}</span>
            </div>
            <div class="hero-profile-stats">
              <span class="profile-stat">HP <strong>${PLAYER_PROFILE.maxHp}</strong></span>
              <span class="profile-stat">查克拉 <strong>${PLAYER_PROFILE.maxChakra}</strong></span>
              <span class="profile-stat">攻 <strong>${PLAYER_PROFILE.attack}</strong></span>
              <span class="profile-stat">防 <strong>${PLAYER_PROFILE.defense}</strong></span>
              <span class="profile-stat">速度 <strong>${PLAYER_PROFILE.speed.toFixed(2)}</strong></span>
            </div>
          </div>
        </div>
      </header>

      <main class="builder-content">
        <!-- Loadout Pages & 10-Slot Bar -->
        <section class="builder-card loadout-section" aria-label="忍術配置頁與技能槽">
          <div class="page-tabs-row" role="tablist" aria-label="忍術配置分頁">
            ${tabsHtml}
          </div>

          <div class="active-page-header">
            <div class="active-page-copy">
              <h2 class="section-title">${escapeHtml(activePage.name)}</h2>
              <p class="active-page-desc">${escapeHtml(activePage.description)}</p>
            </div>
            <div class="active-page-actions">
              <button type="button" class="ghost-btn" data-action="reset-page">
                ↺ 恢復預設
              </button>
              <button type="button" class="ghost-btn ghost-btn-danger" data-action="clear-page">
                🗑 清空本頁
              </button>
            </div>
          </div>

          <div class="slots-header">
            <span class="slots-title">已裝備技能槽 — ${UNLOCKED_SKILL_SLOTS}/${TOTAL_SKILL_SLOTS} 開放</span>
            <span class="slots-hint">目前 ${equippedIds.length}/${UNLOCKED_SKILL_SLOTS} 格 · 點擊已裝技能卸下</span>
          </div>

          <div class="skill-slots-grid">
            ${slotsHtml.join('')}
          </div>

          ${
            uiState.slotFullNotice
              ? `<div class="slot-full-notice" role="alert">
                   <span class="notice-icon">⚠️</span>
                   <span>${escapeHtml(uiState.slotFullNotice)}</span>
                   <button type="button" class="notice-dismiss" data-action="dismiss-notice" aria-label="關閉提示">✕</button>
                 </div>`
              : ''
          }
        </section>

        <!-- Real-Time Probability & Chakra Strategy Panel -->
        <section class="builder-card strategy-section" aria-label="機率與查克拉分析面板">
          <div class="strategy-grid">
            <div class="chakra-panel ${chakraStateClass}">
              <div class="panel-header-row">
                <h2 class="panel-title">💧 配置查克拉總消耗</h2>
                <span class="chakra-readout ${chakraStateClass}">
                  ${validation.totalChakraCost} / ${validation.maxChakraBudget} CP
                </span>
              </div>
              <div class="chakra-meter-track" role="progressbar" aria-valuenow="${validation.totalChakraCost}" aria-valuemin="0" aria-valuemax="${validation.maxChakraBudget}">
                <div class="chakra-meter-fill ${chakraStateClass}" style="width:${chakraBarWidth}%"></div>
              </div>
              ${
                validation.errors.length > 0
                  ? `<div class="validation-error-box" role="alert">
                       <div class="validation-error-title">
                         ${validation.isOverBudget ? '🚨 查克拉超支！無法開始戰鬥' : '⚠️ 配置尚未完成'}
                       </div>
                       <ul class="validation-error-list">
                         ${validation.errors.map((err) => `<li>${escapeHtml(err)}</li>`).join('')}
                       </ul>
                     </div>`
                  : `<div class="chakra-ok-note">✅ 查克拉配置在預算範圍內（剩餘 ${validation.maxChakraBudget - validation.totalChakraCost} CP 裕度）</div>`
              }
              <div class="metrics-block">
                <div class="metrics-label">預計戰術效果</div>
                <div class="metrics-chips">
                  <span class="metric-chip metric-atk">⚔️ 進攻 <strong>${validation.estimatedMetrics.offenseScore}</strong></span>
                  <span class="metric-chip metric-cc">⛓️ 控制 <strong>${validation.estimatedMetrics.controlCount}</strong></span>
                  <span class="metric-chip metric-heal">💚 回復續航 <strong>${validation.estimatedMetrics.sustainScore}</strong></span>
                  <span class="metric-chip metric-def">🛡️ 防禦護盾 <strong>${validation.estimatedMetrics.defenseScore}</strong></span>
                </div>
                <div class="covered-elements-row">
                  <span class="elements-label">涵蓋元素</span>
                  <div class="elements-chips">${elementsHtml}</div>
                </div>
              </div>
            </div>

            <div class="probability-panel">
              <div class="panel-header-row">
                <h2 class="panel-title">🎲 各時機類別總觸發機率</h2>
                <span class="timing-diversity-chip">${validation.estimatedMetrics.timingDiversity} 種時機</span>
              </div>

              <div class="on-attack-banner ${validation.onAttackGuaranteed ? 'is-guaranteed' : 'is-partial'}">
                <div class="on-attack-banner-text">
                  ${
                    validation.onAttackGuaranteed
                      ? `✅ 自己攻擊時總機率 ${validation.onAttackTotalRate}% — 必發技能代替普攻！`
                      : `自己攻擊時總機率 ${validation.onAttackTotalRate}%（剩餘 ${onAttackRemaining}% 機率普攻）`
                  }
                </div>
                <div class="on-attack-meter-track">
                  <div class="on-attack-meter-fill" style="width:${onAttackBarWidth}%"></div>
                </div>
              </div>

              <div class="timing-breakdown-list">
                ${timingBreakdownHtml}
              </div>

              <p class="strategy-hint">
                💡 核心策略：同類堆機率求穩定，或分散唔同時機形成連鎖
              </p>
            </div>
          </div>
        </section>

        <!-- Skill Pool & Inspector -->
        <section class="builder-card pool-section" aria-label="技能庫">
          <div class="pool-header">
            <div class="pool-title-group">
              <h2 class="section-title">技能庫 — ${SKILLS.length} 招，點擊圖示裝備 / 卸下</h2>
              <span class="pool-count-badge">顯示 ${filteredSkills.length}/${SKILLS.length}</span>
            </div>
            ${
              hasActiveFilter
                ? '<button type="button" class="ghost-btn ghost-btn-sm" data-action="reset-filters">清除篩選</button>'
                : ''
            }
          </div>

          <div class="filters-stack">
            <div class="filter-row filter-scroll-row" data-scroll-key="timing" role="group" aria-label="時機篩選">
              ${timingPillsHtml}
            </div>
            <div class="filter-row-split">
              <div class="filter-row filter-scroll-row" data-scroll-key="role" role="group" aria-label="職能篩選">
                ${rolePillsHtml}
              </div>
              <label class="element-select-wrap" aria-label="元素篩選">
                <span class="sr-only">元素篩選</span>
                <select class="element-select" data-action="filter-element">
                  ${elementOptionsHtml}
                </select>
              </label>
            </div>
          </div>

          <div class="pool-layout">
            <div class="pool-grid-col">
              <div class="skill-pool-grid">
                ${skillTilesHtml}
              </div>
            </div>
            <aside class="skill-inspector-card" data-role="skill-inspector" aria-label="技能詳情">
              ${inspectedSkill ? renderInspectorInner(inspectedSkill, equippedSet, isSlotsFull, assets) : ''}
            </aside>
          </div>
        </section>

        <!-- Opponent Selector -->
        <section class="builder-card enemy-section" aria-label="選擇挑戰對手">
          <div class="pool-header">
            <h2 class="section-title">選擇挑戰對手 — ${ENEMIES.length} 個難度</h2>
            <span class="pool-count-badge">當前對手：${escapeHtml(selectedEnemy.difficultyLabel)}・${escapeHtml(selectedEnemy.name)}</span>
          </div>
          <div class="enemy-cards-grid">
            ${enemiesHtml}
          </div>
        </section>
      </main>

      <!-- Sticky Start Battle Action Bar -->
      <footer class="builder-action-bar" aria-label="開戰操作列">
        <div class="action-bar-inner">
          <div class="action-bar-summary">
            <div class="action-enemy-line">
              <span class="action-label">對手</span>
              <strong class="action-enemy-name" style="color:${getSafeColor(selectedEnemy.accentColor)}">
                ${escapeHtml(selectedEnemy.difficultyLabel)}・${escapeHtml(selectedEnemy.name)}
              </strong>
            </div>
            <div class="action-meta-line">
              <span class="action-chakra ${validation.isOverBudget ? 'is-over' : ''}">
                查克拉 ${validation.totalChakraCost} / ${validation.maxChakraBudget}
              </span>
              <span class="action-sep">·</span>
              <span class="action-proc ${validation.onAttackGuaranteed ? 'is-guaranteed' : ''}">
                主攻 ${validation.onAttackTotalRate}%
              </span>
            </div>
            ${
              disabledReason
                ? `<div class="action-disabled-reason">${escapeHtml(disabledReason)}</div>`
                : ''
            }
          </div>
          <button
            type="button"
            id="start-battle-btn"
            class="start-battle-btn"
            data-action="start-battle"
            ${validation.valid ? '' : 'disabled'}
          >
            ⚔️ 開始自動戰鬥
          </button>
        </div>
      </footer>
    </div>
  `;

  // Restore horizontal pill scroll offsets across re-renders
  const timingScrollEl = container.querySelector<HTMLElement>(
    '[data-scroll-key="timing"]',
  );
  if (timingScrollEl) {
    timingScrollEl.scrollLeft = uiState.timingScrollLeft;
    timingScrollEl.addEventListener(
      'scroll',
      () => {
        uiState.timingScrollLeft = timingScrollEl.scrollLeft;
      },
      { passive: true },
    );
  }

  const roleScrollEl = container.querySelector<HTMLElement>(
    '[data-scroll-key="role"]',
  );
  if (roleScrollEl) {
    roleScrollEl.scrollLeft = uiState.roleScrollLeft;
    roleScrollEl.addEventListener(
      'scroll',
      () => {
        uiState.roleScrollLeft = roleScrollEl.scrollLeft;
      },
      { passive: true },
    );
  }

  // Bind inspector toggle helper so hover previews also keep button clickable
  const inspectorEl = container.querySelector<HTMLElement>(
    '[data-role="skill-inspector"]',
  );
  const bindInspectorButton = (): void => {
    const toggleBtn = inspectorEl?.querySelector<HTMLButtonElement>(
      '[data-action="inspector-toggle"]',
    );
    if (!toggleBtn) return;
    toggleBtn.addEventListener('click', () => {
      const skillId = toggleBtn.dataset.skillId;
      if (skillId) {
        handleSkillToggle(skillId);
      }
    });
  };
  bindInspectorButton();

  const updateInspectorPreview = (skill: SkillDefinition): void => {
    if (!inspectorEl) return;
    inspectorEl.innerHTML = renderInspectorInner(
      skill,
      equippedSet,
      isSlotsFull,
      assets,
    );
    bindInspectorButton();
  };

  // --- Wire events ---
  container
    .querySelectorAll<HTMLButtonElement>('[data-action="select-page"]')
    .forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.pageIndex);
        if (!Number.isNaN(idx)) {
          uiState.slotFullNotice = null;
          options.onSelectPage(idx);
        }
      });
    });

  container
    .querySelector('[data-action="reset-page"]')
    ?.addEventListener('click', () => {
      uiState.slotFullNotice = null;
      options.onResetPage();
    });

  container
    .querySelector('[data-action="clear-page"]')
    ?.addEventListener('click', () => {
      uiState.slotFullNotice = null;
      options.onClearPage();
    });

  container
    .querySelector('[data-action="dismiss-notice"]')
    ?.addEventListener('click', () => {
      uiState.slotFullNotice = null;
      rerender();
    });

  container
    .querySelectorAll<HTMLButtonElement>('[data-action="unequip-slot"]')
    .forEach((btn) => {
      btn.addEventListener('click', () => {
        const skillId = btn.dataset.skillId;
        if (skillId) {
          uiState.inspectedSkillId = skillId;
          uiState.slotFullNotice = null;
          options.onToggleSkill(skillId);
        }
      });
      btn.addEventListener('mouseenter', () => {
        const skillId = btn.dataset.skillId;
        const skill = skillId ? SKILL_MAP.get(skillId) : undefined;
        if (skill) updateInspectorPreview(skill);
      });
      btn.addEventListener('mouseleave', () => {
        if (inspectedSkill) updateInspectorPreview(inspectedSkill);
      });
    });

  container
    .querySelectorAll<HTMLButtonElement>('[data-action="filter-timing"]')
    .forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.value as TriggerTiming | 'all' | undefined;
        if (!val) return;
        uiState.timingFilter = val;
        rerender();
      });
    });

  container
    .querySelectorAll<HTMLButtonElement>('[data-action="filter-role"]')
    .forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.value as SkillRole | 'all' | undefined;
        if (!val) return;
        uiState.roleFilter = val;
        rerender();
      });
    });

  const elementSelect = container.querySelector<HTMLSelectElement>(
    '[data-action="filter-element"]',
  );
  elementSelect?.addEventListener('change', () => {
    uiState.elementFilter = elementSelect.value as ElementType | 'all';
    rerender();
  });

  container
    .querySelector('[data-action="reset-filters"]')
    ?.addEventListener('click', () => {
      uiState.timingFilter = 'all';
      uiState.roleFilter = 'all';
      uiState.elementFilter = 'all';
      rerender();
    });

  container
    .querySelectorAll<HTMLButtonElement>('[data-action="toggle-skill"]')
    .forEach((btn) => {
      btn.addEventListener('click', () => {
        const skillId = btn.dataset.skillId;
        if (skillId) {
          handleSkillToggle(skillId);
        }
      });
      btn.addEventListener('mouseenter', () => {
        const skillId = btn.dataset.skillId;
        const skill = skillId ? SKILL_MAP.get(skillId) : undefined;
        if (skill) updateInspectorPreview(skill);
      });
      btn.addEventListener('mouseleave', () => {
        if (inspectedSkill) updateInspectorPreview(inspectedSkill);
      });
    });

  container
    .querySelectorAll<HTMLButtonElement>('[data-action="select-enemy"]')
    .forEach((btn) => {
      btn.addEventListener('click', () => {
        const enemyId = btn.dataset.enemyId;
        if (enemyId) {
          options.onSelectEnemy(enemyId);
        }
      });
    });

  const startBtn = container.querySelector<HTMLButtonElement>('#start-battle-btn');
  startBtn?.addEventListener('click', () => {
    if (!validation.valid) return;
    options.onStartBattle();
  });
}
