import './styles/main.css';
import type { LoadoutPage } from './types/battle';
import { UNLOCKED_SKILL_SLOTS } from './engine/constants';
import { simulateBattle } from './engine/battleEngine';
import { resolveLoadoutSkills, validateLoadout } from './engine/loadout';
import { generateBattleSeed } from './engine/rng';
import { SKILL_MAP } from './data/skills';
import { ENEMIES, PLAYER_PROFILE, getEnemyById } from './data/enemies';
import { cloneDefaultLoadoutPages } from './data/presets';
import { probeGameAssets, type AssetAvailability } from './data/assets';
import { renderSkillBuilder } from './ui/skillBuilder';
import { mountBattleView, type BattleViewController } from './ui/battleView';

const appRoot = document.querySelector<HTMLElement>('#app');
if (!appRoot) {
  throw new Error('Root container #app not found in index.html');
}
const app: HTMLElement = appRoot;

let view: 'builder' | 'battle' = 'builder';
const pages: LoadoutPage[] = cloneDefaultLoadoutPages();
let activePageIndex = 0;
let selectedEnemyId = ENEMIES[0].id;
let assets: AssetAvailability = {
  hero: false,
  enemy: false,
  battleBackground: false,
  skillIcons: false,
};
let activeBattleController: BattleViewController | null = null;

function destroyBattleView(): void {
  if (activeBattleController) {
    activeBattleController.destroy();
    activeBattleController = null;
  }
}

function getActivePage(): LoadoutPage {
  return pages[activePageIndex] ?? pages[0];
}

function renderBuilder(): void {
  destroyBattleView();
  view = 'builder';
  renderSkillBuilder(app, {
    pages,
    activePageIndex,
    selectedEnemyId,
    assets,
    onSelectPage: (pageIndex) => {
      if (pageIndex < 0 || pageIndex >= pages.length) return;
      activePageIndex = pageIndex;
      renderBuilder();
    },
    onToggleSkill: (skillId) => {
      if (!SKILL_MAP.has(skillId)) return;
      const page = getActivePage();
      const existingIndex = page.skillIds.indexOf(skillId);
      if (existingIndex >= 0) {
        page.skillIds.splice(existingIndex, 1);
      } else if (page.skillIds.length < UNLOCKED_SKILL_SLOTS) {
        page.skillIds.push(skillId);
      }
      renderBuilder();
    },
    onClearPage: () => {
      const page = getActivePage();
      page.skillIds = [];
      renderBuilder();
    },
    onResetPage: () => {
      const defaults = cloneDefaultLoadoutPages();
      const defaultPage = defaults[activePageIndex];
      if (defaultPage) {
        pages[activePageIndex] = defaultPage;
      }
      renderBuilder();
    },
    onSelectEnemy: (enemyId) => {
      selectedEnemyId = getEnemyById(enemyId).id;
      renderBuilder();
    },
    onStartBattle: () => {
      launchBattle();
    },
  });
}

function launchBattle(): void {
  const activePage = getActivePage();
  const validation = validateLoadout(activePage.skillIds, SKILL_MAP);
  if (!validation.valid) {
    if (view !== 'builder') {
      renderBuilder();
    }
    return;
  }

  const enemy = getEnemyById(selectedEnemyId);
  const playerSkills = resolveLoadoutSkills(activePage.skillIds, SKILL_MAP);
  const enemySkills = resolveLoadoutSkills(enemy.skillIds, SKILL_MAP);

  destroyBattleView();
  const result = simulateBattle(
    { profile: PLAYER_PROFILE, skills: playerSkills },
    { profile: enemy, skills: enemySkills },
    { seed: generateBattleSeed(), enableSchoolPassives: true },
  );

  view = 'battle';
  activeBattleController = mountBattleView(app, {
    result,
    playerProfile: PLAYER_PROFILE,
    enemyProfile: enemy,
    playerSkills,
    enemySkills,
    assets,
    allEnemies: ENEMIES,
    onRematch: () => {
      launchBattle();
    },
    onEditLoadout: () => {
      renderBuilder();
      window.scrollTo({ top: 0 });
    },
    onSwitchEnemy: (enemyId) => {
      selectedEnemyId = getEnemyById(enemyId).id;
      launchBattle();
    },
  });
  window.scrollTo({ top: 0 });
}

// Render immediately with SVG/CSS placeholders so first paint is instantaneous
renderBuilder();

// Probe optional drop-in art inside assets/*.jpg and refresh builder once if found
void probeGameAssets().then((probed) => {
  const hasAnyAsset =
    probed.hero || probed.enemy || probed.battleBackground || probed.skillIcons;
  if (!hasAnyAsset) {
    return;
  }
  assets = probed;
  if (view === 'builder') {
    renderBuilder();
  }
});
