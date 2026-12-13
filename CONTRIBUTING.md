# Contributing to HoldemLab

感謝你對 **HoldemLab** 開源德州撲克 AI 訓練平台的興趣！我們歡迎任何形式的貢獻，包含新增 AI Agent Harness、改進 GTO 範圍表、新增教學情境題或優化牌桌介面。

## 開發原則
1. **保持零外部執行依賴 (Zero Runtime Dependencies)**：本專案直接以 Node.js >= 22.18 原生 TypeScript 執行，不使用需要龐大 `node_modules` 的框架，請維持 `erasableSyntaxOnly` 相容的 TypeScript 語法（例如使用 `type` union 而非 `enum`）。
2. **嚴守資訊隔離原則**：任何 AI Agent Harness 的 Prompt **絕不可**洩漏其他座位的底牌或尚未發出的牌堆，修改 `src/ai/promptBuilder.ts` 後務必通過 `tests/ai-harness.test.ts` 的安全測試。
3. **籌碼守恆與規則嚴謹**：修改 `src/engine/` 必須通過 7 張牌評估、邊池分配與多手牌籌碼守恆測試。

## 常見擴充方式

### 新增一個 OAuth CLI Agent Harness
1. 在 `src/engine/types.ts` 的 `HarnessProvider` 型別加入新 Provider 名稱。
2. 在 `src/ai/harnesses.ts` 的 `probeAllHarnesses()` 加入執行檔偵測與登入指引，並在 `invokeStructuredHarness()` 實作對應的非互動 CLI 呼叫（務必使用 `spawn(bin, args)` 陣列參數，避免 Shell Injection，並限制唯讀/無工具模式）。
3. 在 `public/js/harnessModal.js` 的下拉選單加入對應選項。

### 新增實戰教學情境題
直接於 `src/analytics/scenarios.ts` 的 `TRAINING_SCENARIOS` 陣列新增一筆 `TrainingScenario`，前端「撲克學院 & 情境題」將自動載入。

## 提交前檢查
```bash
node --test --test-reporter=spec "tests/*.test.ts"
for f in public/js/*.js; do node --check "$f"; done
```
