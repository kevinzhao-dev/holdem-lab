# ♠ ♥ ♦ ♣ HoldemLab — AI 德州撲克科學訓練室 & Multi-Agent Harness Arena

[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](./LICENSE)
[![Node.js >= 22.18](https://img.shields.io/badge/Node.js-%3E%3D22.18%20(Zero%20Deps)-38bdf8.svg)](https://nodejs.org/)
[![No-Limit Hold'em](https://img.shields.io/badge/Game-NLHE%206--Max%20%7C%20HU%20%7C%20SNG-f5c542.svg)](#)

**HoldemLab** 是一款為「想從新手科學進階到真人牌桌」所打造的開源 Web 德州撲克訓練與對戰平台。
它將 **精準的無上限德州撲克引擎**、**即時 Monte Carlo 勝率 / EV / GTO 範圍數學分析**，以及你本機已付費訂閱並透過 OAuth 登入的 **AI Agent Harnesses（Antigravity `agy`、Claude Code `claude`、OpenAI Codex `codex`）** 結合在同一張牌桌上。

> **Zero-Dependency 開箱即用**：採用 Node.js 原生 TypeScript 執行與原生 ESM 前端，免 `npm install`、無繁重依賴，clone 後一行指令即可開桌。

---

## ✨ 核心特色

### 1. 串接你現有的付費 OAuth Agent Harness（免重複申請 API Key）
直接在 Web UI 的 **「AI 對手設定」** 中，為牌桌上不同座位指定不同 AI 引擎與真人牌風：

| Provider | 驗證方式 | 本機呼叫安全模式 | 特性 |
| :--- | :--- | :--- | :--- |
| **Antigravity (`agy`)** | `agy login` (OAuth) | `agy -p --disable-slash-commands --output-format json --json-schema` | 複用既有訂閱，結構化 JSON 決策 |
| **Claude Code (`claude`)** | `claude auth login` (OAuth) | `claude -p --safe-mode --tools "" --no-session-persistence --json-schema` | 停用本機工具與歷史紀錄，純推理最安全 |
| **Codex CLI (`codex`)** | `codex login` (OAuth) | `codex exec --ephemeral --sandbox read-only --output-schema` | 唯讀沙盒無狀態推理 |
| **OpenAI-Compatible / Ollama** | 本機 Endpoint / API Key | `/v1/chat/completions` (`json_object`) | 支援 Ollama / LM Studio 本機模型 |
| **Built-in GTO Math Engine** | 內建免登入 | 本地毫秒級演算 | 零延遲、零費用，亦作為外部 CLI 超時自動備援 |

🔒 **嚴格資訊隔離（防作弊設計）**：系統送給每個 AI 座位的 Prompt **只包含該座位自己的 2 張底牌、公共牌、籌碼量與公開行動歷史**，絕不洩漏玩家或其他對手的底牌（並有自動化安全測試把關）。外部 CLI 一律在系統暫存資料夾（`$TMPDIR/holdem-lab-harness`）中執行，不會讀到本專案的檔案或 CLAUDE.md / AGENTS.md 等指示檔。

### 2. 科學化學習與真人牌桌銜接
- **三種對戰賽制**：預設 **6-Max 現金桌**（100BB 深籌碼，最貼近主流真人桌）、**Heads-Up 1v1 單挑**（使用單挑專屬範圍：按鈕開池約 80%、大盲防守約 70%，而非套用 6 人桌表）、**SNG 錦標賽（盲注與 Ante 漸升）**。
- **即時科學儀表板（教學模式 vs 實戰模式一鍵切換）**：
  - **對手範圍推估 (Range Inference)**：只根據公開資訊（位置、翻前加注層級、每條街的下注/跟注/過牌與下注尺度）推估每位對手的加權範圍（1326 組合），並以熱圖顯示
  - **對範圍勝率 (Equity vs Range)**：Monte Carlo 計算你對「推估範圍」的勝率，同時顯示對隨機牌的勝率作對照——讓你看見「對手加注後，你的 KJ 其實沒那麼強」
  - **EV 決策表**：棄牌 / 過牌 / 跟注 / 多種下注尺度逐一估算 EV（BB），包含棄牌率 (Fold Equity)、被跟注時勝率、位置帶來的勝率實現，以及聽牌的隱含賠率；差距很小時標示為「混合策略」
  - **底池賠率 (Pot Odds) / 所需勝率 / SPR / 最小防守頻率 (MDF)**
  - **翻後補牌與聽牌偵測 (Outs & Rule of 2 & 4)**：自動辨識同花聽牌、兩頭順、卡順、組合聽牌與高牌
  - **牌面結構分析 (Board Texture)**：乾燥面 (Dry) / 中性面 / 濕潤面 (Wet) 與 GTO C-Bet 尺度指南
- **13×13 互動式 GTO 翻前範圍矩陣**：依位置（`UTG / HJ / CO / BTN / SB / BB`）與加注層級高亮你的起手牌落點。
- **每一步決策 EV Loss 評分**：像西洋棋引擎一樣對你的每次操作評定（精準 → 小偏差 → 失誤 → 大失誤）並量化損失的 BB 數；教學模式下每次行動後立即彈出回饋，手牌結束後列出整手復盤。
- **職業級 HUD 與自動漏洞診斷 (Leak Finder)**：即時統計你的 `VPIP / PFR / 3-Bet / C-Bet / AF / WTSD / W$SD / BB/100`，對標 6-Max 真人贏家基準直接點出壞習慣。
- **6 種真人對手模擬牌風**：`GTO 均衡大師`、`TAG 緊兇常客`、`LAG 鬆兇高壓`、`Calling Station 跟注站`、`Nit 緊弱石頭`、`Maniac 瘋狂玩家`。內建 AI 翻前依位置與前面行動使用各自的範圍（模擬 600 手：Nit VPIP≈10%、TAG≈20%、LAG≈27%、跟注站≈34%），翻後以同一套 EV 引擎加上牌風偏好與隨機擾動做決策，短籌碼（≤12BB）切換為 Push/Fold。
- **6 道實戰情境演練題**：一鍵載入真實高壓場景（BTN 偷盲面對 3-Bet、同花聽牌賠率、乾燥面 C-Bet、轉牌 15-Out 組合聽牌、河牌滿池 MDF 抓詐唬、UTG 紀律棄牌）。情境題是獨立沙盒：做完後下一手會還原你原本的籌碼、按鈕位置、盲注與 HUD，不會污染真實戰績。
- **擬真 AI 反應時間**：頂部「⏱」可設定 AI 出手的時間區間（例如 1–20 秒，隨時可調）。簡單的決定接近最短時間，困難的決定（大注、河牌、選項勢均力敵、要投入大半籌碼）接近最長時間；AI 其實早就算好，只是刻意等到時間到才出手，就像真人在猶豫。每個動作會留在座位、牌桌中央與下方的行動紀錄列上。
- **SNG 名次結算**：記錄每位玩家的淘汰順序與名次，你被淘汰或奪冠時顯示最終名次。
- **牌後 AI 深度復盤 & 思維解密**：每手牌結束後揭曉所有 AI 對手當時的底牌與思考理由，並可一鍵呼叫 `agy` / `claude` / `codex` 撰寫中文深度教練報告！

---

## 🚀 快速開始 (Quick Start)

### 環境需求
- **Node.js >= 22.18**（支援原生 TypeScript 執行；推薦 Node 24 / 26）
- （選用）若要啟用付費 AI Agent 對手，請先於終端確認至少一個 CLI 已透過 OAuth 登入：
  ```bash
  agy login          # Antigravity CLI
  claude auth login  # Claude Code CLI
  codex login        # OpenAI Codex CLI
  ```

### 啟動遊戲
```bash
git clone https://github.com/kevinzhao-dev/holdem-lab.git
cd holdem-lab
npm start
```
打開瀏覽器前往 **[http://127.0.0.1:3456](http://127.0.0.1:3456)** 即可開始遊玩！

### 執行自動化測試
```bash
node --test --test-reporter=spec "tests/*.test.ts"
```

---

## 🎓 推薦學習路線（從零到真人牌桌）

1. **第一階段（建立起手牌與賠率直覺）**：保持頂部 **「即時教學」開啟**，搭配 **「學院 & 情境題」** 完成 6 道經典情境題。輪到你時，右側 **🎯 教練** 分頁會說明建議動作與理由，並顯示勝率與所需勝率的對照；**🧩 範圍** 分頁可切換「你的起手範圍」與「對手推估範圍」熱圖。
2. **第二階段（讀懂高手思維）**：進入 **「AI 對手設定」**，一鍵啟用 `agy + claude + codex` 混戰桌。每手結束後點開 **「📜 復盤」**，閱讀各 AI 對手在每個街頭的下注理由，並呼叫 AI 教練做牌後深度復盤。
3. **第三階段（模擬真人上桌考試）**：關閉 **「即時教學」** 進入 **實戰模式**（隱藏所有即時提示），連續打 30–50 手後打開 **「📊 HUD」**，檢查你的 `VPIP`（目標 20–28%）、`PFR`（目標 16–24%）、`AF`（目標 2.0–3.5）與每手平均 EV Loss。當你能穩定把 EV Loss 壓低並正確剝削跟注站 / 緊弱玩家時，你就具備上真人桌的扎實底子了！

---

## ⌨️ 快捷鍵
- `Space`：發下一手牌；AI 思考時按下可跳過等待
- `F`：棄牌 (Fold)
- `C`：過牌 / 跟注 (Check / Call)
- `R`：依滑桿金額下注 / 加注 (Bet / Raise)
- `A`：全下 (All-in)
- `1`–`5`：套用下注尺度快捷鈕（翻前為 BB / 倍數，翻後為底池百分比）
- `↑` / `↓`：下注金額 ±1BB
- `Esc`：關閉視窗

---

## 🏗 專案架構
詳見 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) 與 [CONTRIBUTING.md](./CONTRIBUTING.md)。

```text
src/
├── engine/      # 無上限德州撲克核心規則（7張牌評估器、主池/邊池、6-Max/HU/SNG 狀態機）
├── analytics/   # 對手範圍推估、對範圍勝率、EV 決策引擎、Outs/聽牌偵測、13×13 GTO 範圍、牌面結構、EV 評分與漏洞診斷
├── ai/          # 6 種真人牌風、內建 GTO 引擎、防作弊資訊隔離 Prompt、OAuth CLI Harness 轉接器
└── server/      # 零依賴 HTTP Server、REST API 與牌局調度器
public/          # Web 牌桌介面、互動範圍矩陣、HUD 儀表板、Harness 設定中心、撲克學院
tests/           # 牌型、籌碼守恆、邊池、數學分析、資訊隔離安全與 API 端對端測試
```

## 📄 License
MIT License — 歡迎 Fork、貢獻新 AI Harness 或更多 GTO 教學情境！詳見 [LICENSE](./LICENSE)。
