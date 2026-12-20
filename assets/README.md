# 原創美術素材目錄（`assets/`）

本目錄已放入 4 張由 Grok Image 生成的原創動漫畫風 `.jpg` 素材，前端啟動時會自動探測並載入；若任何圖片遺失或載入失敗，會自動 fallback 用原創 CSS / SVG / emoji placeholder，唔會阻塞操作。

> **版權提醒**：所有圖檔必須為原創動漫畫風素材，唔好放入原遊戲截圖或版權素材。

## 已交付圖檔與實測規格

| 檔名 | 用途 | 比例 | 實測解像度 | 畫面內容與備註 |
| --- | --- | --- | --- | --- |
| `battle-background.jpg` | 戰鬥場景背景 | `16:9` | `1792×1008` | 黃昏櫻花道場配圓形石砌擂台，中央留出對峙空間 |
| `hero-ninja.jpg` | 玩家忍者立繪及角落頭像 | `1:1` | `1408×1408` | Q 版藍髮橙色圍巾男忍（面朝左側），清晰深色動漫描邊與純白 `#ffffff` 背景 |
| `enemy-ninja.jpg` | 敵方忍者立繪及角落頭像 | `1:1` | `1408×1408` | Q 版銀髮紫色女忍持苦無（面朝左側），清晰深色動漫描邊與純白 `#ffffff` 背景 |
| `skill-icons.jpg` | 技能圖示精靈圖（Sprite Sheet） | `1:1`（3 列 × 3 行） | `1408×1408` | 9 枚光澤圓角方格技能圖示（外圍與格間帶黑色邊距） |

## 角色白底去背（Runtime Transparent Cutout）

由於 `hero-ninja.jpg` 與 `enemy-ninja.jpg` 為純白 `#ffffff` 背景，瀏覽器端執行 `probeGameAssets()` 時會自動以 [`src/data/assets.ts`](../src/data/assets.ts) 的 `createTransparentCutoutUrl()` 生成透明背景 PNG Data URL（儲存於 `heroCutoutUrl` / `enemyCutoutUrl`）：

- 離屏 `<canvas>` 等比縮至最大邊長 `560×560`，確保處理速度維持於數毫秒內。
- 由四條外框邊界（`x=0`、`x=w-1`、`y=0`、`y=h-1`）出發執行 4 連通 queue BFS flood fill，將外部純白背景（`r,g,b >= 232` 且 `max-min <= 24`）設為透明（`alpha = 0`），保留描邊內的銀髮、眼睛等白色細節。
- 對緊貼已清除背景邊緣的極亮低飽和像素（`lum >= 210` 且 `sat <= 32`）執行單次 anti-alias 羽化，避免在黃昏道場背景上出現鋸齒白邊。
- 整個流程以 `try/catch` 保護；若處於無 Canvas 環境或像素讀取受限，會自動 fallback 使用原始 `.jpg`。
- `getFighterVisualHtml()` 支援 `variant: 'avatar' | 'stage'`，使用去背 PNG 時會附帶 `is-cutout` CSS class。

## `skill-icons.jpg` 3×3 精確裁切說明

- 格線固定為 **3 列（cols）× 3 行（rows）= 9 格**（非均分，帶有黑色外邊框與格間空隙）。
- 執行期依 `SKILL_SPRITE_TILES` 實測中心點於 `1408×1408` 內裁切 `340×340` 正方形視窗（`background-size: 414.1176% 414.1176%`），避開黑色外框。
- 9 個 `spriteIndex`（`0`–`8`）與語意映射：

| `spriteIndex` | 格位（row, col） | 圖示內容 | 實測中心 `(cx, cy)` | 對應技能 |
| --- | --- | --- | --- | --- |
| `0` | `(0, 0)` | 火焰漩渦 | `(258, 261)` | `fire_ember_slash`、`fire_phoenix_spiral`、`fire_blazing_revenge`、`taijutsu_crimson_surge` |
| `1` | `(0, 1)` | 水浪 | `(700, 260)` | `water_mirror_barrier`、`water_tide_counter` |
| `2` | `(0, 2)` | 雷擊 | `(1144, 256)` | `lightning_arc_thrust`、`lightning_thunder_judgement`、`lightning_flash_followup` |
| `3` | `(1, 0)` | 風刃手裏劍旋風 | `(258, 686)` | `wind_gale_step`、`wind_razor_gust`、`wind_phantom_riposte`、`taijutsu_gale_kick` |
| `4` | `(1, 1)` | 土岩護盾 | `(702, 684)` | `earth_granite_bulwark`、`earth_quaking_counter` |
| `5` | `(1, 2)` | 醫療綠葉 | `(1143, 691)` | `medical_spring_renewal`、`medical_vital_mist` |
| `6` | `(2, 0)` | 紫影分身／幻術／咒印 | `(258, 1119)` | `seal_spirit_shackle`、`seal_karma_drain`、`genjutsu_crimson_veil`、`genjutsu_mirror_insight` |
| `7` | `(2, 1)` | 毒霧 | `(701, 1118)` | `tool_venom_kunai` |
| `8` | `(2, 2)` | 寒冰／晶體苦無 | `(1146, 1125)` | `water_frost_prison`、`tool_wire_shatter` |

- 只要 `assets/skill-icons.jpg` 不存在或載入失敗，技能卡與裝備槽會自動改用各技能的原創 `iconEmoji` 與元素色塊顯示。

## 自動載入與建置行為

由 [`vite.config.ts`](../vite.config.ts) 內的 `serveRepoAssetsPlugin` 處理：

- **`vite dev` / `vite preview`**：請求 `/assets/<filename>` 時（支援 `.jpg`、`.jpeg`、`.png`、`.webp`、`.svg`），若 repo 的 `assets/` 存在該檔案會直接回傳並設定對應 `Content-Type`；否則交回 Vite 正常處理。
- **`vite build`**：建置結束（`closeBundle`）時，會自動將 repo `assets/` 內所有圖片檔複製到 `dist/assets/`，保持靜態部署路徑一致（`base: './'`）。
- 4 張圖片可以逐張補齊，獨立自動載入；唔需要一次放齊。
