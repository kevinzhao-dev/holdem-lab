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

4. **Range-Based Equity & EV Decision Engine** (`src/analytics/rangeModel.ts`, `src/analytics/decisionEngine.ts`):
   - `inferSeatRange()` turns each opponent's **public** line (position, preflop role such as open / 3-bet / call-3-bet / limp / short-stack shove, and every postflop bet / call / check with its size) into a weighted range over all 1326 combos. Aggressive lines keep value plus weighted draws, calls keep the top ~60%, checks cap the range. Known dead cards (the observer's own hole cards and the board) are removed.
   - `equityVsRanges()` runs Monte Carlo against one weighted range per opponent, using rejection sampling to resolve card conflicts.
   - `analyzeDecision()` prices every candidate action as EV relative to folding now (in BB):
     - check = R·eq·pot
     - call = R·eq·(pot + call) − call + implied odds
     - bet/raise = P(fold)·pot + P(call)·(R′·eq_vs_calling_range·(pot + bet + villain call) − bet)
     - Fold probability comes from a defend frequency of max(MDF, 1 − 1.3·required equity), split across opponents. R is equity realization: 1 in position, 0.88 out of position, 1 on the river.
     - Actions within max(0.15 BB, 3% of pot) of the best are reported as a mixed strategy.
   - The same engine drives the live coach (`coach.ts`), per-decision EV-loss grading (`auditHeroDecision`), the built-in bots (EV + persona bias + Gumbel noise, `gtoBot.ts`) and the advisory table sent to LLM seats (`promptBuilder.ts`). Everything here uses public information only.

5. **Training Drill Isolation & Tournament Results** (`src/server/sessionStore.ts`):
   - `loadScenario()` snapshots real stacks, HUD, button, hand number and blind level. The next `dealNextHand()` (or the next drill) restores them, so drills never touch real results. Drill hands are also skipped in HUD statistics.
   - In SNG mode, `recordHandEnd()` records the elimination order. `getTournamentStatus()` exposes placement and blocks dealing once the hero busts or wins.

6. **Harness Sandboxing** (`src/ai/harnesses.ts`): every external CLI is spawned with `cwd` set to `$TMPDIR/holdem-lab-harness`, with tools disabled and no session persistence, so agents cannot read repository files or pick up project instructions.
