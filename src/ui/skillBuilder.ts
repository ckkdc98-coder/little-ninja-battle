import type { LoadoutPage, SkillDefinition } from '../types/battle';
import type { AssetAvailability } from '../data/assets';
import { skillIconCss } from '../data/assets';
import { ENEMIES } from '../data/enemies';
import { SKILL_MAP, SKILLS } from '../data/skills';
import {
  ELEMENT_META,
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

const ui = { notice: '', libScroll: 0 };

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

/** Pure: compact per-timing trigger-rate summary for the equipped skills. */
export function timingSummary(skillIds: readonly string[]): { label: string; rate: number; count: number; guaranteed: boolean; color: string }[] {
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
      return { label: meta.label, rate: v.rate, count: v.count, guaranteed: timing === 'on_attack' && v.rate >= 100, color: safeColor(meta.color), order: meta.order };
    })
    .sort((a, b) => a.order - b.order)
    .map(({ order: _o, ...rest }) => rest);
}

export function renderSkillBuilder(container: HTMLElement, options: SkillBuilderOptions): void {
  const { pages, activePageIndex, selectedEnemyId } = options;
  const pageIdx = activePageIndex >= 0 && activePageIndex < pages.length ? activePageIndex : 0;
  const page = pages[pageIdx];
  const equipped = page.skillIds;
  const equippedSet = new Set(equipped);
  const validation = validateLoadout(equipped, SKILL_MAP);
  if (equipped.length < UNLOCKED_SKILL_SLOTS && ui.notice.startsWith('槽位')) ui.notice = '';

  const prevLib = container.querySelector<HTMLElement>('[data-role="library"]');
  if (prevLib) ui.libScroll = prevLib.scrollTop;

  const slots: string[] = [];
  for (let i = 0; i < TOTAL_SKILL_SLOTS; i++) {
    const skill = equipped[i] ? SKILL_MAP.get(equipped[i]) : undefined;
    if (skill) {
      slots.push(`<button class="sb-slot is-filled" data-unequip="${escapeHtml(skill.id)}" title="${escapeHtml(skill.name)}：點擊卸下">
        ${iconHtml(skill)}<span class="sb-slot-name">${escapeHtml(skill.name)}</span></button>`);
    } else {
      slots.push(`<div class="sb-slot is-empty"><span class="sb-slot-no">${i + 1}</span><span class="sb-slot-name">空</span></div>`);
    }
  }

  const chips = timingSummary(equipped)
    .map(
      (t) =>
        `<span class="sb-chip${t.guaranteed ? ' is-guaranteed' : ''}" style="--c:${t.color}">${escapeHtml(t.label)} ${t.rate}%${t.guaranteed ? ' 必發' : ''}</span>`,
    )
    .join('');

  const cards = SKILLS.map((s) => {
    const on = equippedSet.has(s.id);
    const t = TIMING_META[s.timing];
    const el = ELEMENT_META[s.element];
    return `<button class="sb-card${on ? ' is-on' : ''}" data-skill="${escapeHtml(s.id)}" title="${escapeHtml(s.description)}" style="--el:${safeColor(el.color, '#94a3b8')}">
      ${iconHtml(s)}
      <span class="sb-card-name">${escapeHtml(s.name)}</span>
      <span class="sb-card-meta"><span class="sb-el">${escapeHtml(el.label)}・</span>${escapeHtml(t.label)}${s.triggerRate}%</span>
      <span class="sb-card-cost">查克拉 ${s.chakraCost}</span>
    </button>`;
  }).join('');

  const enemies = ENEMIES.map(
    (e) => `<button class="sb-enemy${e.id === selectedEnemyId ? ' is-on' : ''}" data-enemy="${escapeHtml(e.id)}" style="--ac:${safeColor(e.accentColor)}">
      <span class="sb-enemy-name">${escapeHtml(e.name)}</span><span class="sb-enemy-diff">${escapeHtml(e.difficultyLabel)}</span></button>`,
  ).join('');

  const pct = Math.min(100, Math.round((validation.totalChakraCost / validation.maxChakraBudget) * 100));
  const status = !validation.valid
    ? validation.isOverBudget
      ? `查克拉超支 ${validation.totalChakraCost}/${validation.maxChakraBudget}`
      : (validation.errors[0] ?? '請先裝備技能')
    : ui.notice;

  container.innerHTML = `<div class="sb2">
    <header class="sb-top">
      <h1 class="sb-title">技能配置</h1>
      <div class="sb-tabs" role="tablist">${PAGE_LABELS.map(
        (l, i) => `<button class="sb-tab${i === pageIdx ? ' is-on' : ''}" role="tab" data-page="${i}">${l}</button>`,
      ).join('')}</div>
      <button class="sb-mini" data-act="clear">清空</button>
      <button class="sb-mini" data-act="reset">還原</button>
    </header>
    <section class="sb-slots" aria-label="已裝備技能">${slots.join('')}</section>
    <section class="sb-sum">
      <div class="sb-chips">${chips || '<span class="sb-hint">點選下方技能裝備（10 格全開）</span>'}</div>
      <div class="sb-chakra ${validation.isOverBudget ? 'is-over' : ''}"><span>查克拉 ${validation.totalChakraCost}/${validation.maxChakraBudget}</span><i style="width:${pct}%"></i></div>
    </section>
    <section class="sb-library" data-role="library" aria-label="技能庫">${cards}</section>
    <footer class="sb-bottom">
      <div class="sb-enemies" aria-label="選擇對手">${enemies}</div>
      <div class="sb-status${validation.valid ? '' : ' is-bad'}">${escapeHtml(status)}</div>
      <button class="sb-start" data-act="start" ${validation.valid ? '' : 'disabled'}>開始戰鬥</button>
    </footer>
  </div>`;

  const lib = container.querySelector<HTMLElement>('[data-role="library"]');
  if (lib) lib.scrollTop = ui.libScroll;

  container.querySelectorAll<HTMLElement>('[data-page]').forEach((b) =>
    b.addEventListener('click', () => options.onSelectPage(Number(b.dataset.page))),
  );
  container.querySelectorAll<HTMLElement>('[data-unequip]').forEach((b) =>
    b.addEventListener('click', () => options.onToggleSkill(b.dataset.unequip ?? '')),
  );
  container.querySelectorAll<HTMLElement>('[data-skill]').forEach((b) =>
    b.addEventListener('click', () => {
      const id = b.dataset.skill ?? '';
      if (!equippedSet.has(id) && equipped.length >= UNLOCKED_SKILL_SLOTS) {
        ui.notice = '槽位已滿，請先點擊上方技能卸下';
        renderSkillBuilder(container, options);
        return;
      }
      ui.notice = '';
      options.onToggleSkill(id);
    }),
  );
  container.querySelectorAll<HTMLElement>('[data-enemy]').forEach((b) =>
    b.addEventListener('click', () => options.onSelectEnemy(b.dataset.enemy ?? '')),
  );
  container.querySelector('[data-act="clear"]')?.addEventListener('click', () => options.onClearPage());
  container.querySelector('[data-act="reset"]')?.addEventListener('click', () => options.onResetPage());
  container.querySelector('[data-act="start"]')?.addEventListener('click', () => {
    if (validation.valid) options.onStartBattle();
  });
}
