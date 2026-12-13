# HoldemLab Architecture

## High-Level System Flow

```mermaid
flowchart LR
    UI["Web UI (public/)<br/>Poker Table · 13x13 Matrix · HUD"] <-->|REST JSON| Server["Node HTTP Server<br/>src/server/index.ts"]
    Server --> Session["GameSessionManager<br/>src/server/sessionStore.ts"]
    Session --> Engine["NLHE Engine<br/>src/engine/"]
    Session --> Analytics["Scientific Coach & Quant Lab<br/>src/analytics/"]
    Session --> AI["AI Orchestrator & Harnesses<br/>src/ai/harnesses.ts"]
    AI --> Builtin["Built-in GTO Math Bot"]
    AI --> AGY["Antigravity CLI (agy -p)"]
    AI --> Claude["Claude Code CLI (claude -p)"]
    AI --> Codex["Codex CLI (codex exec)"]
    AI --> OAI["OpenAI-Compatible / Ollama"]
```

## Key Design Decisions

1. **Deterministic Rules + Probabilistic Math + LLM Reasoning**:
   - The deterministic engine (`src/engine/`) is the sole source of truth for deck shuffling (`node:crypto` `randomInt`), hand evaluation (`src/engine/evaluator.ts`), legal bet bounds, and exact main/side pot payouts (`src/engine/pots.ts`).
   - External AI harnesses receive pre-computed math signals (Monte Carlo equity, pot odds, outs, board texture, public opponent HUDs) alongside a strict JSON Schema (`POKER_DECISION_JSON_SCHEMA`). Every returned action is sanitized and clamped via `sanitizeDecisionToLegal()` so an LLM can never stall or corrupt a hand.

2. **Information Hiding & Anti-Cheat Boundary**:
   - During an active hand, `GameSessionManager.getClientView()` masks all non-human seats' hole cards and internal AI reasoning.
   - `buildAgentDecisionPrompt(state, seatIndex)` only reads `state.seats[seatIndex].holeCards` and public table state.
   - Once `handActive` transitions to `false`, full showdown information and AI thought chains unlock in the post-hand review tab for maximum learning value.

3. **Non-Blocking Per-Seat AI Stepping**:
   - Because external OAuth CLIs (`agy`, `claude`, `codex`) take 2–12 seconds per reasoning turn, the client advances AI turns one seat at a time via `POST /api/hand/step-ai`. This allows live per-seat thinking indicators and prevents long HTTP timeouts.
