# TopWarlords 頂尖對戰：15元名將聯合作戰 (Combined Warlords)

> ⚔️ 結合日韓中純歷史名將的戰略對決 Web 遊戲，支援 3D 古戰場推演沙盤、三階段古戰場戰術推演、名將點將錄全鑑與天梯榮譽榜！

[![License: MIT](https://img.shields.io/badge/License-MIT-amber.svg)](LICENSE)
[![Vanilla JS](https://img.shields.io/badge/Vanilla-ES6+-cyan.svg)](https://developer.mozilla.org/en-US/docs/Web/JavaScript)
[![Three.js](https://img.shields.io/badge/WebGL-Three.js_r128-blue.svg)](https://threejs.org/)

🎮 **線上遊玩**：<https://topwarlords.vercel.app/>　｜　📜 版本紀錄：[CHANGELOG.md](CHANGELOG.md)

---

## 🏛️ 遊戲核心特色

1. **125 位日韓中歷史名將全鑑**：
   - 涵蓋春秋戰國、秦漢、三國、兩晉南北朝、宋朝、日本源平／南北朝／戰國與韓國三國／高麗／朝鮮時代。
   - 嚴格限定純歷史真實名將（排除民間演義、單一戰役者、刺客與雜兵部隊，100% 皆為終身長才統帥）。
   - 名將稱號、傳記與戰法典故以正史為準（《三國演義》情節不寫成史實）；兵器沿用通俗形象，日本武將保留軍記物傳說。
   - 國別分布：🇨🇳 中國 75 位、🇯🇵 日本 38 位、🇰🇷 韓國 12 位。
   - 五大兵團人數均衡：奔雷突騎、重甲陷陣、神射強弩、先登奇兵、軍師奇謀各 25 位。

2. **$15 軍令預算組隊競技**：
   - 五大作戰兵團（⚡ 奔雷突騎、🛡️ 重甲陷陣、🏹 神射強弩、⚔️ 先登奇兵、📜 軍師奇謀）嚴格各選 1 位。
   - $1～$5 費用五階級距，自由搭配，杜絕 Meta 固化。
   - 全武將以配對抽樣模擬校準：個別勝率皆落在 44–56%，同費用階不出現數值倒掛（CI 自動把關）。

3. **🏛️ 3D 古戰場微縮推演沙盤 (WebGL / Three.js)**：
   - 引入黑胡桃木推演沙盤與水墨地表。
   - 名將 3D 立體戰棋標記（帶陣營青銅／琉璃金邊基座與即時 3D 浮動血條）。
   - 支援 3D 拋物線萬箭齊發、奔雷突騎衝鋒撞擊、先登跳蕩騰躍與中軍死鬥打擊。
   - 戰場畫面每場固定一種（預設 3D），可於戰鬥中設定 `[下一場改 2D／3D]`；支援秒速跳過動畫。
   - **無雙戰法切入演出**：全 125 位名將專屬招式名與 3D 特效；$4～$5 名將完整演出、$1～$3 精簡節奏，可切換「完整／精簡／關閉」。

4. **三大階段古戰場戰術推演**：
   - **階段一**：軍師奇謀帷幄、先制破陣斬首。
   - **階段二**：神射弩陣箭雨攔截、奔雷突騎先機爭奪、先登奇兵水陸交鋒。
   - **階段三**：中軍主力混戰死鬥（氣力三階遞減、百戰老將機制）。

5. **陣法協同與歷史羈絆（錦上添花，不主導強度）**：
   - 四大陣法協同（依兵種與能力組合觸發）：
     - 📜 **八陣神機網**：頂級軍師 ＋ 斷騎護陣／神射強弩／弓騎突將。
     - ⚡ **奇正相生陣**：傳奇飛將 ＋ 先登死士／火攻隊。
     - ⚔️ **水陸伏波破暗陣**：先登奇兵 ＋ 謀略高士／登高觀瞻。
     - 🛡️ **步騎火砲合圍**：重甲陷陣 ＋ 攻城器械／前觀校射。
   - 十組歷史羈絆（同陣營名將同隊觸發，效果約 1–2%）：蜀漢英烈、曹魏五子霸府、江東都督英傑、戰國主從齊心、三韓護國精忠、戰國兵家名帥、大漢天威、大宋忠烈、源氏屋島奇襲、北齊雙璧。

6. **📜 東亞名將點將錄全鑑 (`armory.html`)**：
   - 多維度矩陣篩選：支援 5 大兵團、3 國陣營、費用等級、18 種古代兵法辭典檢索。
   - 點擊展開全息名將傳記與實戰數值雷達。

7. **天梯 11 級古代軍銜榮譽榜**：
   - 由「軍候百夫長」一路晉升至「天下大將軍」（含折衝都尉、校尉、中郎將、都督軍事、衛將軍、車騎大將軍、驃騎大將軍等）。
   - 100 支歷史天梯名門軍團實時防禦。

8. **連線與雲端**：
   - Google 帳號登入、跨裝置雲端存檔（僅寫入私有節點，不儲存 email）。
   - BO5 線上對戰（PeerJS ＋ Firebase 中繼）與錦標賽房間。

---

## 🚀 本地快速啟動

專案採用純原生 Web 技術架構（Vanilla HTML5 + CSS3 + ES6+ JS + WebGL），零打包建置步驟：

```bash
# 複製專案
git clone https://github.com/newreply01/TopWarlords.git
cd TopWarlords

# 啟動本機伺服器
python -m http.server 8080
```

在瀏覽器造訪 `http://localhost:8080` 即可遊玩！

---

## 📂 專案架構目錄

```
TopWarlords/
├── index.html              # 主指揮所介面 (5x5 名將徵召看板、3D 戰場推演台)
├── armory.html             # 東亞名將點將錄全鑑 (125 位名將傳記與兵法辭典)
├── style.css               # 主題樣式 (含 3D 沙盤、水墨古風與 RWD 自適應)
├── all_warlords.json       # 125 位名將資料匯出（由 tools/export_units.py 產生）
├── vercel.json             # Vercel 部署設定與安全標頭 (CSP)
├── sw.js / manifest.json   # PWA Service Worker 與應用資訊
├── js/
│   ├── app.js              # 主前端互動與對戰流程中樞
│   ├── data.js             # 武將數值、戰法與典故、陣法協同、歷史羈絆
│   ├── engine.js           # 確定性古戰場推演計算核心（兵法教條、狀態效果）
│   ├── battle-3d*.js       # 3D 古戰場推演引擎、模型與貼圖 (Three.js)
│   ├── battle-figures.js   # 戰場兵俑佈陣
│   ├── musou-*.js          # 無雙戰法切入演出、招式名與招牌特效
│   ├── ladder-data.js      # 100 支歷史天梯軍團與 11 級古代軍銜
│   ├── ladder.js           # 天梯排位與 CRS-15 積分算法
│   ├── cloud-sync.js       # Google 登入與雲端存檔
│   ├── firebase-*.js       # Firebase 設定與錦標賽
│   ├── online-pvp.js       # BO5 線上對戰
│   ├── telemetry.js        # 匿名戰績統計
│   ├── armory.js           # 點將錄頁面
│   ├── sound.js            # 古代戰場聲學合成引擎
│   └── poster-help.js      # Canvas 戰報海報與遊戲說明
├── assets/
│   ├── icons/              # PWA 應用圖示
│   └── warlords/           # 名將卡牌圖資 (*.jpg)
├── docs/
│   ├── FIREBASE_ISOLATION_SPEC.md # 與姊妹作 TopClash 的 Firebase 與本機儲存隔離規格
│   └── MUSOU_VFX_TASKS.md         # 無雙演出實作任務書（已完成，存檔參考）
├── tools/                  # 平衡模擬、資料匯出、版本號同步等工具
└── test/                   # Node 單元測試與 Playwright E2E 測試
```

---

## 🌐 部署

- 主站：**<https://topwarlords.vercel.app/>**，推送 `main` 後由 Vercel 自動部署，並套用 [vercel.json](vercel.json) 的安全標頭。
- GitHub Pages 已於 v7.15.14 停用。
- Google 登入需在 Firebase Console 的 Authentication 授權網域加入部署網域（目前為 `topwarlords.vercel.app`）。
- 姊妹作 [TopClash](https://topclash.vercel.app/) 共用同一 Firebase 專案，資料隔離方式見 [docs/FIREBASE_ISOLATION_SPEC.md](docs/FIREBASE_ISOLATION_SPEC.md)。

---

## 🛠️ 開發流程

| 情境 | 必做步驟 |
| :--- | :--- |
| 任何 JS／CSS／HTML 變更 | `python tools/bump_version.py X.Y.Z` 同步全站版本號（Service Worker 快取以 `?v=` 嚴格比對），並在 [CHANGELOG.md](CHANGELOG.md) 新增該版紀錄 |
| 修改 `js/data.js` 的武將資料 | `python tools/export_units.py` 重新產生 `all_warlords.json` 與 `tools/all_units.json` |
| 刻意調整戰鬥數值、戰法或陣形 | `node tools/balance_guard.js` 確認平衡守門通過，再以 `node test/test_engine_golden.js --update` 更新固定種子快照 |
| 調整版面樣式 | 依 `style.css` 檔尾「RWD 版面層」的分界修改（精簡 ≤1023px、桌機 ≥1024px），再以 `python test/test_full_gameplay.py` 檢查 13 種視窗尺寸 |
| 新增或修改武將文字 | 以正史為準，不把演義情節寫成史實（兵器與日本傳說維持現狀） |

Windows 執行 Python 工具時建議設定 `PYTHONIOENCODING=utf-8`。

## ✅ 測試

GitHub Actions（[.github/workflows/ci.yml](.github/workflows/ci.yml)）於每次推送執行：

```bash
node test/test_battle_figures.js      # 兵俑佈陣
node test/test_spatial_audio.js       # 空間音效
node test/test_engine_golden.js       # 240 場固定種子戰果快照
node test/test_cloud_sync_privacy.js  # 雲端存檔隱私（不外洩 email）
node test/test_tournament_round.js   # 單機錦標賽結算與戰史重播
python tools/verify_integrity.py      # 資料完整性
node tools/balance.js                 # 平衡報告
node tools/balance_guard.js           # 平衡守門（武將勝率 44–56%、無數值倒掛、陣形勝率）
python test/test_warlords_engine.py   # Playwright：引擎
python test/test_armory.py            # Playwright：點將錄
python test/test_pvp_integrity.py     # Playwright：線上對戰
python test/test_3d_context_loss.py   # Playwright：3D 情境遺失復原
```

---

## 📜 授權協議

本專案基於 [MIT License](LICENSE) 開源授權。
