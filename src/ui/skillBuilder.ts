import type { ElementType, LoadoutPage, SkillDefinition } from '../types/battle';
import type { AssetAvailability } from '../data/assets';
import { skillIconCss } from '../data/assets';
import { ENEMIES } from '../data/enemies';
import { SKILL_MAP, SKILLS } from '../data/skills';
import {
  ALL_ELEMENTS,
  ELEMENT_META,
  SCHOOL_PASSIVE_ENHANCEMENT,
  TIMING_META,
  TOTAL_SKILL_SLOTS,
  UNLOCKED_SKILL_SLOTS,
} from '../engine/constants';
import { validateLoadout } from '../engine/loadout';
import '../styles/builder.css';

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

const PAGE_LABELS = ['配置一', '配置二', '配置三'] as const;

const ELEMENT_ORDER = new Map<ElementType, number>(
  ALL_ELEMENTS.map((el, i) => [el, i]),
);

const ui: {
  notice: string;
  libScroll: number;
  filterScroll: number;
  chipsScroll: number;
  activeElementFilter: 'all' | ElementType;
  inspectedSkillId: string;
} = {
  notice: '',
  libScroll: 0,
  filterScroll: 0,
  chipsScroll: 0,
  activeElementFilter: 'all',
  inspectedSkillId: '',
};

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeColor(c: string | undefined, fallback = '#38bdf8'): string {
  return c && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(c) ? c : fallback;
}

function iconHtml(skill: SkillDefinition): string {
  const color = safeColor(ELEMENT_META[skill.element]?.color, '#94a3b8');
  return `<span class="sb-icon" style="${skillIconCss(skill.spriteIndex)}--el:${color}" role="img" aria-label="${escapeHtml(skill.name)}"></span>`;
}

function buildDetailContent(skill: SkillDefinition | undefined): {
  html: string;
  title: string;
} {
  if (!skill) {
    return {
      html: '<span class="sb-detail-empty">移至或點選技能查看詳細規格</span>',
      title: '',
    };
  }
  const el = ELEMENT_META[skill.element];
  const t = TIMING_META[skill.timing];
  const elColor = safeColor(el?.color, '#94a3b8');
  const tColor = safeColor(t?.color, '#38bdf8');
  const isEst = skill.chakraSource === 'estimated';
  const estTag = isEst
    ? '<span class="sb-est" title="查克拉消耗為估計值">估</span>'
    : '';
  const desc = skill.description ?? '';
  const fullTitle = `${skill.name} · ${t.label} ${skill.triggerRate}% · 查克拉 ${skill.chakraCost}${isEst ? '（估）' : ''} · ${desc}`;
  return {
    html:
      `<span class="sb-detail-dot" style="--el:${elColor}" aria-hidden="true"></span>` +
      `<strong class="sb-detail-name">${escapeHtml(skill.name)}</strong>` +
      `<span class="sb-detail-sep" aria-hidden="true">·</span>` +
      `<span class="sb-detail-spec" style="--c:${tColor}">${escapeHtml(t.label)} ${skill.triggerRate}%</span>` +
      `<span class="sb-detail-sep" aria-hidden="true">·</span>` +
      `<span class="sb-detail-chakra">查克拉 ${skill.chakraCost}${estTag}</span>` +
      `<span class="sb-detail-sep" aria-hidden="true">·</span>` +
      `<span class="sb-detail-desc">${escapeHtml(desc)}</span>`,
    title: fullTitle,
  };
}

/** Pure: compact per-timing trigger-rate summary for the equipped skills. */
export function timingSummary(
  skillIds: readonly string[],
): {
  label: string;
  rate: number;
  count: number;
  guaranteed: boolean;
  color: string;
}[] {
  const byTiming = new Map<string, { rate: number; count: number }>();
  for (const id of skillIds) {
    const s = SKILL_MAP.get(id);
    if (!s) continue;
    const cur = byTiming.get(s.timing) ?? { rate: 0, count: 0 };
    cur.rate += s.triggerRate;
    cur.count += 1;
    byTiming.set(s.timing, cur);
  }
  return [...byTiming.entries()]
    .map(([timing, v]) => {
      const meta = TIMING_META[timing as keyof typeof TIMING_META];
      return {
        label: meta.label,
        rate: v.rate,
        count: v.count,
        guaranteed: timing === 'on_attack' && v.rate >= 100,
        color: safeColor(meta.color),
        order: meta.order,
      };
    })
    .sort((a, b) => a.order - b.order)
    .map(({ order: _o, ...rest }) => rest);
}

export function renderSkillBuilder(
  container: HTMLElement,
  options: SkillBuilderOptions,
): void {
  const { pages, activePageIndex, selectedEnemyId } = options;
  const pageIdx =
    activePageIndex >= 0 && activePageIndex < pages.length
      ? activePageIndex
      : 0;
  const page = pages[pageIdx];
  const equipped = page.skillIds;
  const equippedSet = new Set(equipped);
  const validation = validateLoadout(equipped, SKILL_MAP);
  if (equipped.length < UNLOCKED_SKILL_SLOTS && ui.notice.startsWith('槽位')) {
    ui.notice = '';
  }

  const prevLib = container.querySelector<HTMLElement>('[data-role="library"]');
  if (prevLib) ui.libScroll = prevLib.scrollTop;
  const prevFilters = container.querySelector<HTMLElement>(
    '[data-role="filters"]',
  );
  if (prevFilters) ui.filterScroll = prevFilters.scrollLeft;
  const prevChips = container.querySelector<HTMLElement>('[data-role="chips"]');
  if (prevChips) ui.chipsScroll = prevChips.scrollLeft;

  const activeFilter: 'all' | ElementType =
    ui.activeElementFilter === 'all' ||
    ELEMENT_ORDER.has(ui.activeElementFilter)
      ? ui.activeElementFilter
      : 'all';

  const filteredSkills =
    activeFilter === 'all'
      ? [...SKILLS].sort(
          (a, b) =>
            (ELEMENT_ORDER.get(a.element) ?? 99) -
            (ELEMENT_ORDER.get(b.element) ?? 99),
        )
      : SKILLS.filter((s) => s.element === activeFilter);

  const inspectedSkill =
    (ui.inspectedSkillId ? SKILL_MAP.get(ui.inspectedSkillId) : undefined) ??
    filteredSkills[0] ??
    SKILLS[0];
  if (inspectedSkill && !ui.inspectedSkillId) {
    ui.inspectedSkillId = inspectedSkill.id;
  }

  const slots: string[] = [];
  for (let i = 0; i < TOTAL_SKILL_SLOTS; i++) {
    const skill = equipped[i] ? SKILL_MAP.get(equipped[i]) : undefined;
    if (skill) {
      const elColor = safeColor(ELEMENT_META[skill.element]?.color, '#94a3b8');
      slots.push(
        `<button type="button" class="sb-slot is-filled" data-unequip="${escapeHtml(skill.id)}" style="--el:${elColor}" title="${escapeHtml(skill.name)}：點擊卸下">` +
          `${iconHtml(skill)}<span class="sb-slot-name">${escapeHtml(skill.name)}</span></button>`,
      );
    } else {
      slots.push(
        `<div class="sb-slot is-empty" aria-label="槽位 ${i + 1} 空"><span class="sb-slot-no">${i + 1}</span><span class="sb-slot-name">空</span></div>`,
      );
    }
  }

  const passivePct = Math.round(SCHOOL_PASSIVE_ENHANCEMENT * 100);
  const passivePill = `<span class="sb-chip sb-passive" title="${ALL_ELEMENTS.length}系被動強化：發動率與可強化數值 +${passivePct}%">${ALL_ELEMENTS.length}系被動 +${passivePct}%</span>`;

  const timingChips = timingSummary(equipped)
    .map(
      (t) =>
        `<span class="sb-chip${t.guaranteed ? ' is-guaranteed' : ''}" style="--c:${t.color}">${escapeHtml(t.label)} ${t.rate}%${t.guaranteed ? ' 必發' : ''}</span>`,
    )
    .join('');

  const chipsHtml = timingChips
    ? `${timingChips}${passivePill}`
    : `${passivePill}<span class="sb-hint">點選下方技能裝備（${TOTAL_SKILL_SLOTS} 格全開）</span>`;

  const filterButtons = [
    `<button type="button" class="sb-filter${activeFilter === 'all' ? ' is-on' : ''}" data-filter="all" aria-pressed="${activeFilter === 'all' ? 'true' : 'false'}">全部</button>`,
    ...ALL_ELEMENTS.map((elKey) => {
      const el = ELEMENT_META[elKey];
      const color = safeColor(el.color, '#94a3b8');
      const isOn = activeFilter === elKey;
      return `<button type="button" class="sb-filter${isOn ? ' is-on' : ''}" data-filter="${escapeHtml(elKey)}" style="--el:${color}" aria-pressed="${isOn ? 'true' : 'false'}"><i class="sb-filter-dot" aria-hidden="true"></i>${escapeHtml(el.label)}</button>`;
    }),
  ].join('');

  const detail = buildDetailContent(inspectedSkill);

  const isMatrix = activeFilter === 'all';
  const schoolRowCounts = new Map<ElementType, number>();
  const cards = filteredSkills
    .map((s) => {
      const on = equippedSet.has(s.id);
      const t = TIMING_META[s.timing];
      const el = ELEMENT_META[s.element];
      const elColor = safeColor(el.color, '#94a3b8');
      const col = (ELEMENT_ORDER.get(s.element) ?? 0) + 1;
      const row = (schoolRowCounts.get(s.element) ?? 0) + 1;
      schoolRowCounts.set(s.element, row);
      const isEst = s.chakraSource === 'estimated';
      const estTag = isEst
        ? '<span class="sb-est" title="查克拉消耗為估計值">估</span>'
        : '';
      const matrixStyle = isMatrix ? `--sc:${col};--sr:${row};` : '';
      const titleLines = [
        `${s.name}（${el.label} · ${t.label} ${s.triggerRate}% · 查克拉 ${s.chakraCost}${isEst ? ' 估' : ''}）`,
        s.description,
      ];
      if (isEst && s.estimateNote) {
        titleLines.push(`註：${s.estimateNote}`);
      }
      return (
        `<button type="button" class="sb-card${on ? ' is-on' : ''}" data-skill="${escapeHtml(s.id)}" title="${escapeHtml(titleLines.join('\n'))}" style="--el:${elColor};${matrixStyle}" aria-pressed="${on ? 'true' : 'false'}">` +
        `<span class="sb-card-el" aria-hidden="true">${escapeHtml(el.label)}</span>` +
        `${on ? '<span class="sb-card-badge" aria-hidden="true">已裝</span>' : ''}` +
        `${iconHtml(s)}` +
        `<span class="sb-card-name">${escapeHtml(s.name)}</span>` +
        `<span class="sb-card-meta">${escapeHtml(t.label)}${s.triggerRate}%</span>` +
        `<span class="sb-card-cost">查克拉 ${s.chakraCost}${estTag}</span>` +
        `</button>`
      );
    })
    .join('');

  const enemies = ENEMIES.map(
    (e) =>
      `<button type="button" class="sb-enemy${e.id === selectedEnemyId ? ' is-on' : ''}" data-enemy="${escapeHtml(e.id)}" style="--ac:${safeColor(e.accentColor)}" aria-pressed="${e.id === selectedEnemyId ? 'true' : 'false'}">` +
      `<span class="sb-enemy-name">${escapeHtml(e.name)}</span><span class="sb-enemy-diff">${escapeHtml(e.difficultyLabel)}</span></button>`,
  ).join('');

  const pct = Math.min(
    100,
    Math.round((validation.totalChakraCost / validation.maxChakraBudget) * 100),
  );
  const status = !validation.valid
    ? validation.isOverBudget
      ? `查克拉超支 ${validation.totalChakraCost}/${validation.maxChakraBudget}`
      : (validation.errors[0] ?? '請先裝備技能')
    : ui.notice || `已配備 ${equipped.length}/${TOTAL_SKILL_SLOTS} · 可出戰`;

  container.innerHTML = `<div class="sb2">
    <header class="sb-top">
      <h1 class="sb-title">技能配置</h1>
      <div class="sb-tabs" role="tablist">${PAGE_LABELS.map(
        (l, i) =>
          `<button type="button" class="sb-tab${i === pageIdx ? ' is-on' : ''}" role="tab" aria-selected="${i === pageIdx ? 'true' : 'false'}" data-page="${i}">${l}</button>`,
      ).join('')}</div>
      <button type="button" class="sb-mini" data-act="clear">清空</button>
      <button type="button" class="sb-mini" data-act="reset">還原</button>
    </header>
    <section class="sb-slots" aria-label="已裝備技能">${slots.join('')}</section>
    <section class="sb-sum">
      <div class="sb-chips" data-role="chips">${chipsHtml}</div>
      <div class="sb-chakra${validation.isOverBudget ? ' is-over' : ''}"><span>查克拉 ${validation.totalChakraCost}/${validation.maxChakraBudget}</span><i style="width:${pct}%"></i></div>
    </section>
    <nav class="sb-filters" data-role="filters" aria-label="系別篩選">${filterButtons}</nav>
    <section class="sb-detail" data-role="detail" aria-live="polite" title="${escapeHtml(detail.title)}">${detail.html}</section>
    <section class="sb-library${isMatrix ? ' is-matrix' : ''}" data-role="library" aria-label="技能庫">${cards}</section>
    <footer class="sb-bottom">
      <div class="sb-enemies" aria-label="選擇對手">${enemies}</div>
      <div class="sb-status${validation.valid ? '' : ' is-bad'}">${escapeHtml(status)}</div>
      <button type="button" class="sb-start" data-act="start" ${validation.valid ? '' : 'disabled'}>開始戰鬥</button>
    </footer>
  </div>`;

  const lib = container.querySelector<HTMLElement>('[data-role="library"]');
  if (lib) lib.scrollTop = ui.libScroll;
  const filterBar = container.querySelector<HTMLElement>(
    '[data-role="filters"]',
  );
  if (filterBar) filterBar.scrollLeft = ui.filterScroll;
  const chipsBar = container.querySelector<HTMLElement>('[data-role="chips"]');
  if (chipsBar) chipsBar.scrollLeft = ui.chipsScroll;

  const detailEl = container.querySelector<HTMLElement>('[data-role="detail"]');
  const showSkillDetail = (skillId: string): void => {
    const skill = SKILL_MAP.get(skillId);
    if (!skill) return;
    ui.inspectedSkillId = skill.id;
    if (detailEl) {
      const next = buildDetailContent(skill);
      detailEl.innerHTML = next.html;
      detailEl.title = next.title;
    }
  };

  container.querySelectorAll<HTMLElement>('[data-page]').forEach((b) =>
    b.addEventListener('click', () => {
      ui.notice = '';
      options.onSelectPage(Number(b.dataset.page));
    }),
  );
  container.querySelectorAll<HTMLElement>('[data-filter]').forEach((b) =>
    b.addEventListener('click', () => {
      const raw = b.dataset.filter ?? 'all';
      const nextFilter: 'all' | ElementType =
        raw === 'all'
          ? 'all'
          : (ALL_ELEMENTS.find((el) => el === raw) ?? 'all');
      if (ui.activeElementFilter === nextFilter) return;
      ui.activeElementFilter = nextFilter;
      ui.libScroll = 0;
      if (nextFilter !== 'all') {
        const cur = ui.inspectedSkillId
          ? SKILL_MAP.get(ui.inspectedSkillId)
          : undefined;
        if (!cur || cur.element !== nextFilter) {
          const first = SKILLS.find((s) => s.element === nextFilter);
          if (first) ui.inspectedSkillId = first.id;
        }
      }
      renderSkillBuilder(container, options);
    }),
  );
  container.querySelectorAll<HTMLElement>('[data-unequip]').forEach((b) => {
    const id = b.dataset.unequip ?? '';
    b.addEventListener('pointerenter', () => showSkillDetail(id));
    b.addEventListener('focus', () => showSkillDetail(id));
    b.addEventListener('click', () => {
      ui.inspectedSkillId = id;
      ui.notice = '';
      options.onToggleSkill(id);
    });
  });
  container.querySelectorAll<HTMLElement>('[data-skill]').forEach((b) => {
    const id = b.dataset.skill ?? '';
    b.addEventListener('pointerenter', () => showSkillDetail(id));
    b.addEventListener('focus', () => showSkillDetail(id));
    b.addEventListener('click', () => {
      ui.inspectedSkillId = id;
      if (!equippedSet.has(id) && equipped.length >= UNLOCKED_SKILL_SLOTS) {
        ui.notice = '槽位已滿，請先點擊上方技能卸下';
        renderSkillBuilder(container, options);
        return;
      }
      ui.notice = '';
      options.onToggleSkill(id);
    });
  });
  container.querySelectorAll<HTMLElement>('[data-enemy]').forEach((b) =>
    b.addEventListener('click', () =>
      options.onSelectEnemy(b.dataset.enemy ?? ''),
    ),
  );
  container.querySelector('[data-act="clear"]')?.addEventListener('click', () => {
    ui.notice = '';
    options.onClearPage();
  });
  container.querySelector('[data-act="reset"]')?.addEventListener('click', () => {
    ui.notice = '';
    options.onResetPage();
  });
  container.querySelector('[data-act="start"]')?.addEventListener('click', () => {
    if (validation.valid) options.onStartBattle();
  });
}
