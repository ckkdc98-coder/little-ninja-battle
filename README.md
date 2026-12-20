# 小小忍者 — 技能砌法 + 自動戰鬥 Demo (`little-ninja-battle`)

Browser-based ninja skill-loadout builder and deterministic Speed-ATB auto-battle demo, built with Vite + TypeScript (static frontend, no backend).

- Project brief: [brief.md](./brief.md)
- Harness & model routing rules: [AGENTS.md](./AGENTS.md)
- Art drop-in guide: [assets/README.md](./assets/README.md)

## 核心功能 / Core Features

- **觸發條件技能配置（Skill Builder）**
  - **10 格已裝備槽位**：**6 格開放 / 4 格鎖定**（Demo 規格），點擊圖示即可裝備 / 卸下（無拖放排序）。
  - **3 頁獨立配置**：預設 `配置一・烈焰必發流`、`配置二・疾風反制連鎖`、`配置三・水土鐵壁回復`，開啟即可一㩒開打，亦可隨時恢復預設或清空本頁。
  - **24 招原創技能**：涵蓋 **10 大元素**（火、水、土、雷、風、體術、忍具、封印、幻術、醫療）、**4 大職能**（攻擊、控制、輔助、回復）及 **10 類觸發時機**（開場時、回合開始、攻擊前、自己攻擊時、命中後、暴擊時、受擊時、閃避時、格擋時、低血量時）。
  - **即時機率與查克拉預算**：配置查克拉上限 `580 CP`；超支或未裝備技能時禁用開始按鈕並明確提示。`自己攻擊時` 總機率 **≥ 100%**（且未被封印、查克拉足夠）時**保證觸發技能代替普攻**。
- **全自動速度軸戰鬥（Speed ATB Auto-Battle）**
  - **速度時間軸**：`Speed`（行動間隔）越低出手越密，上方即時顯示接下來 6 步出招次序。
  - **完整戰鬥結算**：開場技能、DoT（灼燒／中毒／流血）、HoT（再生）、眩暈／冰凍跳回合、封印限技、查克拉不足回落普攻、**暴擊 ≥ 230%**、閃避、格擋（減傷 40%）、護盾吸收、治療與淨化、增減益 Buff/Debuff 及反擊追打連鎖。
  - **60 回合上限**：超時以剩餘 **HP%** 判定勝負。
  - **3 個 AI 對手難度**：初級「疾風丸」、中級「蒼水影」、高級「雷獄赤鬼」，各有獨立屬性與技能組合。
  - **手感與畫面**：頂部中央 `VS`、由中央向兩邊延伸的生命條與查克拉條、角落頭像、攻擊位移／閃光／受擊震屏／浮動傷害數字、`1x / 2x` 即時變速、`跳過` 快轉直達結算、底部色碼滾動戰鬥日誌。
  - **桌面 + 手機直向適配**：支援窄螢幕手機操作（大觸控目標、無水平捲動溢出）。

## 本地預覽與測試 / Local Dev, Build & Tests

```bash
# 1. Install dependencies
npm install

# 2. Start local dev server
npm run dev

# 3. Production build & static preview
npm run build && npm run preview

# 4. Run automated unit & simulation tests (Vitest)
npm test
```

## 原創美術圖檔 / Original Grok Image Art (`assets/`)

以下 4 張原創動漫畫風圖片已提交並預設啟用於 repo root 的 `assets/` 目錄，程式會自動偵測、即時去背建立透明立繪並切片顯示技能圖示（若移除圖檔則會自動退回內建原創 CSS / SVG / emoji placeholder）：

- `assets/hero-ninja.jpg`（`1408×1408`）— 藍髮橘巾 Q 版忍者主角立繪與頭像（執行時自動去背為透明 PNG，並於舞台水平翻轉面向敵人）
- `assets/enemy-ninja.jpg`（`1408×1408`）— 銀髮紫裝女忍對手立繪與頭像（執行時自動去背為透明 PNG，搭配三位敵人各自的 `--enemy-accent` 光暈區分）
- `assets/battle-background.jpg`（`1792×1008`）— 夕陽櫻花道場戰鬥場景背景（底部圓形石地擂台）
- `assets/skill-icons.jpg`（`1408×1408`）— **3 × 3（9 格）** 光澤動漫風元素技能圖示 Sprite Sheet

詳細尺寸比例、去背機制與 `spriteIndex` 格線切片規格見 [assets/README.md](./assets/README.md)。

## 人手驗收清單 / Manual QA Checklist

1. **開 demo**：進入技能配置畫面，確認 3 頁配置 tabs、6/10 開放槽位、4 格鎖定槽、24 招技能庫與 3 個對手卡片顯示正常（桌面與手機直向無橫向溢出）。
2. **預設配置一㩒打到分勝負**：保持「配置一・烈焰必發流」，確認 `自己攻擊時` 顯示必發（≥ 100%）且查克拉未超支，按 `⚔️ 開始自動戰鬥` 觀看自動出招、飄字、狀態與日誌直到分出勝負。
3. **返回改配**：於結算畫面按 `🔧 返回改配`，確認先前的技能配置及已選對手保留。
4. **換技能／測試超支提示**：點擊已裝備槽卸下技能，再從技能庫挑選高消耗技能，驗證查克拉總消耗超過 `580 CP` 時出現紅色超支警告並禁用開始按鈕；嘗試裝滿 6 格後再點未裝備技能確認滿槽提示。
5. **再打觀察觸發與戰報變化**：切換其他配置頁或改配不同時機技能（例如閃避／格擋反擊或水土護盾流），測試 `1x / 2x`、`跳過`、切換對手再戰，觀察出招次序、技能觸發日誌及結算統計確實隨配置改變。

## 聲明 / Scope

- 僅為前端靜態 Demo（無賬號、儲檔、後端、排行榜或公開部署）。
- 所有角色、技能名稱與 placeholder 美術均為原創設計，不含原遊戲素材或任何憑證資料。
