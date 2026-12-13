import { requestAIDecision, requestDeepCoachReview, type CoachReviewResult } from '../ai/harnesses.ts';
import { DEFAULT_REACTION, decisionDifficulty, normalizeReaction, reactionDelayMs, type ReactionRange } from '../ai/thinkTime.ts';
import { PERSONA_LIST } from '../ai/personas.ts';
import {
  auditHeroDecision,
  computeLiveCoachSnapshot,
  diagnoseHeroLeaks,
  type LeakDiagnostic,
  type LiveCoachSnapshot,
} from '../analytics/coach.ts';
import { TRAINING_SCENARIOS } from '../analytics/scenarios.ts';
import {
  applyAction,
  createInitialGameState,
  formatHUDMetrics,
  getLegalActions,
  startNewHand,
  startScenarioHand,
} from '../engine/game.ts';
import type {
  ActionType,
  DecisionAudit,
  GameMode,
  GameState,
  HandSummary,
  HarnessProvider,
  PersonaId,
  PlayerSeat,
  SeatHUDStats,
} from '../engine/types.ts';

interface ScenarioBackup {
  chips: number[];
  hud: SeatHUDStats[];
  sittingOut: boolean[];
  dealerSeatIndex: number;
  handNumber: number;
  blindLevel: number;
  smallBlind: number;
  bigBlind: number;
  ante: number;
}

export interface TournamentStatus {
  over: boolean;
  heroPlace: number | null;
  playersLeft: number;
  totalPlayers: number;
  eliminations: Array<{ seatIndex: number; name: string; place: number; handNumber: number }>;
  winnerName: string | null;
}

export interface PublicSeatView {
  seatIndex: number;
  id: string;
  name: string;
  isHuman: boolean;
  aiConfig?: PlayerSeat['aiConfig'];
  chips: number;
  holeCards: PlayerSeat['holeCards']; // Masked for non-human seats while hand is active
  cardsHidden: boolean;
  /** True when this seat's cards were shown at showdown (vs. revealed post-hand for study) */
  shownAtShowdown: boolean;
  position: PlayerSeat['position'];
  folded: boolean;
  allIn: boolean;
  sittingOut: boolean;
  streetBet: number;
  totalCommitted: number;
  lastAction?: string;
  lastThought?: PlayerSeat['lastThought']; // Revealed ONLY after hand ends
  hud: ReturnType<typeof formatHUDMetrics>;
}

export interface ClientGameView {
  sessionId: string;
  config: GameState['config'];
  handNumber: number;
  blindLevel: number;
  street: GameState['street'];
  handActive: boolean;
  dealerSeatIndex: number;
  actingSeatIndex: number | null;
  heroSeatIndex: number;
  isHeroTurn: boolean;
  isAiTurn: boolean;
  board: GameState['board'];
  pot: number;
  pots: GameState['pots'];
  currentBet: number;
  seats: PublicSeatView[];
  actions: GameState['actions'];
  winners: GameState['winners'];
  currentHandAudits: GameState['currentHandAudits'];
  activeScenarioId?: string;
  activeScenarioTitle?: string;
  tournament: TournamentStatus | null;
  reaction: ReactionRange;
  legalActions: ReturnType<typeof getLegalActions>;
  coachSnapshot: LiveCoachSnapshot | null;
  heroLeaks: LeakDiagnostic[];
  recentHands: HandSummary[];
  personas: typeof PERSONA_LIST;
  scenarios: Array<{
    id: string;
    title: string;
    difficulty: string;
    concept: string;
    briefZh: string;
  }>;
}

export class GameSessionManager {
  state: GameState;
  handHistory: HandSummary[] = [];
  aiBusy = false;
  private scenarioBackup: ScenarioBackup | null = null;
  private eliminations: TournamentStatus['eliminations'] = [];
  /** AI reaction-time range; survives table resets so the user's setting sticks. */
  reaction: ReactionRange = { ...DEFAULT_REACTION };

  constructor(mode: GameMode = 'cash-6max') {
    this.state = createInitialGameState(mode);
  }

  getHeroSeatIndex(): number {
    const idx = this.state.seats.findIndex((s) => s.isHuman);
    return idx >= 0 ? idx : 0;
  }

  resetGame(mode: GameMode): void {
    const prevCoach = this.state.config.coachMode;
    this.state = createInitialGameState(mode);
    this.state.config.coachMode = prevCoach;
    this.handHistory = [];
    this.aiBusy = false;
    this.scenarioBackup = null;
    this.eliminations = [];
  }

  dealNextHand(): void {
    this.aiBusy = false;
    this.restoreScenarioBackup();
    const t = this.getTournamentStatus();
    if (t?.over) {
      throw new Error('本場 SNG 已結束，請點「↻ 重開牌桌」開始新的一場。');
    }
    startNewHand(this.state);
  }

  /** Restores real stacks / HUD / button after a training drill so drills never affect the session. */
  private restoreScenarioBackup(): void {
    const b = this.scenarioBackup;
    if (!b) return;
    this.state.seats.forEach((seat, i) => {
      seat.chips = b.chips[i];
      seat.hud = b.hud[i];
      seat.sittingOut = b.sittingOut[i];
    });
    this.state.dealerSeatIndex = b.dealerSeatIndex;
    this.state.handNumber = b.handNumber;
    this.state.blindLevel = b.blindLevel;
    this.state.config.smallBlind = b.smallBlind;
    this.state.config.bigBlind = b.bigBlind;
    this.state.config.ante = b.ante;
    this.scenarioBackup = null;
  }

  private recordHandEnd(handSummary: HandSummary): void {
    this.handHistory.unshift(handSummary);
    if (this.handHistory.length > 50) this.handHistory.pop();
    if (handSummary.scenarioTitle || this.state.config.mode !== 'sng-6max') return;
    // Track SNG eliminations (bigger starting stack this hand = better place on same-hand busts)
    const busted = this.state.seats
      .filter((s) => s.chips <= 0 && !this.eliminations.some((e) => e.seatIndex === s.seatIndex))
      .sort((a, b) => a.totalCommitted - b.totalCommitted);
    for (const s of busted) {
      this.eliminations.push({ seatIndex: s.seatIndex, name: s.name, place: 0, handNumber: handSummary.handNumber });
    }
    // Recompute places cleanly: last eliminated = best place
    const total = this.state.seats.length;
    this.eliminations.forEach((e, i) => {
      e.place = total - i;
    });
  }

  getTournamentStatus(): TournamentStatus | null {
    if (this.state.config.mode !== 'sng-6max') return null;
    const total = this.state.seats.length;
    const alive = this.state.seats.filter((s) => s.chips > 0);
    const heroIdx = this.getHeroSeatIndex();
    const heroOut = this.eliminations.find((e) => e.seatIndex === heroIdx);
    const winner = alive.length === 1 ? alive[0] : null;
    const over = !this.state.handActive && (Boolean(heroOut) || alive.length <= 1);
    return {
      over,
      heroPlace: heroOut ? heroOut.place : winner?.seatIndex === heroIdx ? 1 : null,
      playersLeft: alive.length,
      totalPlayers: total,
      eliminations: [...this.eliminations],
      winnerName: winner ? winner.name : null,
    };
  }

  loadScenario(scenarioId: string): void {
    const found = TRAINING_SCENARIOS.find((s) => s.id === scenarioId);
    if (!found) {
      throw new Error(`Unknown scenario: ${scenarioId}`);
    }
    // Scenarios are designed for 6-max; preserve seat providers if already 6 seats
    if (this.state.seats.length !== 6) {
      this.resetGame('cash-6max');
    }
    this.aiBusy = false;
    this.restoreScenarioBackup();
    this.scenarioBackup = {
      chips: this.state.seats.map((x) => x.chips),
      hud: this.state.seats.map((x) => ({ ...x.hud })),
      sittingOut: this.state.seats.map((x) => x.sittingOut),
      dealerSeatIndex: this.state.dealerSeatIndex,
      handNumber: this.state.handNumber,
      blindLevel: this.state.blindLevel,
      smallBlind: this.state.config.smallBlind,
      bigBlind: this.state.config.bigBlind,
      ante: this.state.config.ante,
    };
    startScenarioHand(this.state, found.setup);
  }

  setCoachMode(enabled: boolean): void {
    this.state.config.coachMode = enabled;
  }

  updateSeatConfig(
    seatIndex: number,
    patch: {
      name?: string;
      provider?: HarnessProvider;
      persona?: PersonaId;
      model?: string;
      effort?: 'low' | 'medium' | 'high';
    },
  ): void {
    const seat = this.state.seats[seatIndex];
    if (!seat || seat.isHuman) {
      throw new Error('Cannot configure human seat or invalid seatIndex');
    }
    if (!seat.aiConfig) {
      seat.aiConfig = { provider: 'builtin-gto', persona: 'gto-pro', effort: 'low' };
    }
    if (patch.name && patch.name.trim()) seat.name = patch.name.trim().slice(0, 32);
    if (patch.provider) seat.aiConfig.provider = patch.provider;
    if (patch.persona) seat.aiConfig.persona = patch.persona;
    if (typeof patch.model === 'string') {
      seat.aiConfig.model = patch.model.trim() || undefined;
    }
    if (patch.effort) seat.aiConfig.effort = patch.effort;
  }

  applyHeroAction(
    actionType: ActionType,
    amount?: number,
  ): { handSummary?: HandSummary; audit?: DecisionAudit } {
    const heroIdx = this.getHeroSeatIndex();
    if (!this.state.handActive || this.state.actingSeatIndex !== heroIdx) {
      throw new Error('目前尚未輪到你行動');
    }

    // Quantitatively audit Hero's decision BEFORE mutating state
    const audit = auditHeroDecision(this.state, heroIdx, actionType, amount);
    if (audit) {
      this.state.currentHandAudits.push(audit);
    }

    const { handSummary } = applyAction(this.state, heroIdx, actionType, amount);
    if (handSummary) this.recordHandEnd(handSummary);
    return { handSummary, audit: audit ?? undefined };
  }

  /**
   * Executes exactly ONE AI seat's turn (so UI can smoothly show live per-seat thinking).
   */
  setReactionRange(minMs: unknown, maxMs: unknown): ReactionRange {
    this.reaction = normalizeReaction(minMs, maxMs);
    return this.reaction;
  }

  /**
   * `thinkMs` = how long after the request the client should reveal this action
   * (difficulty-based, inside the reaction range).
   */
  async stepSingleAITurn(): Promise<{ acted: boolean; handSummary?: HandSummary; thinkMs?: number }> {
    if (this.aiBusy) return { acted: false };
    if (!this.state.handActive || this.state.actingSeatIndex === null) {
      return { acted: false };
    }
    const actingIdx = this.state.actingSeatIndex;
    const seat = this.state.seats[actingIdx];
    if (!seat || seat.isHuman) return { acted: false };

    this.aiBusy = true;
    try {
      const decision = await requestAIDecision(this.state, actingIdx);
      let thinkMs = this.reaction.minMs;
      try {
        thinkMs = reactionDelayMs(decisionDifficulty(this.state, actingIdx, decision.action, decision.amount), this.reaction);
      } catch {
        // pacing must never break the hand
      }
      const { handSummary } = applyAction(this.state, actingIdx, decision.action, decision.amount, {
        provider: decision.provider,
        latencyMs: decision.latencyMs,
        reasoning: decision.reasoning,
        tableTalk: decision.tableTalk,
        fallbackUsed: decision.fallbackUsed,
      });
      if (handSummary) this.recordHandEnd(handSummary);
      return { acted: true, handSummary, thinkMs };
    } finally {
      this.aiBusy = false;
    }
  }

  async generateCoachReview(
    handNumber: number | undefined,
    provider: HarnessProvider,
    model?: string,
  ): Promise<CoachReviewResult> {
    const summary =
      typeof handNumber === 'number'
        ? this.handHistory.find((h) => h.handNumber === handNumber)
        : this.handHistory[0];

    if (!summary) {
      throw new Error('尚無已完成的牌局可供復盤，請先打完至少一手牌！');
    }
    const hero = this.state.seats[this.getHeroSeatIndex()];
    return requestDeepCoachReview(summary, hero.hud, provider, model);
  }

  /**
   * Builds the sanitized view sent to the Web UI.
   * Ensures AI hole cards & reasoning remain strictly hidden while the hand is in progress.
   */
  getClientView(): ClientGameView {
    const heroIdx = this.getHeroSeatIndex();
    const hero = this.state.seats[heroIdx];
    const handActive = this.state.handActive;
    const isHeroTurn = handActive && this.state.actingSeatIndex === heroIdx;
    const isAiTurn =
      handActive && this.state.actingSeatIndex !== null && this.state.actingSeatIndex !== heroIdx;

    const legalActions = isHeroTurn
      ? getLegalActions(this.state, heroIdx)
      : {
          canFold: false,
          canCheck: false,
          canCall: false,
          callAmount: 0,
          canBet: false,
          canRaise: false,
          minBetOrRaiseTo: 0,
          maxBetOrRaiseTo: 0,
          toCall: 0,
          potSize: this.state.pot,
        };

    // Only compute live coach snapshot when hand is active and Hero has cards
    // Full-precision analysis on Hero's decision points; a lighter one while opponents act.
    const coachSnapshot =
      handActive && hero.holeCards.length === 2 && !hero.folded
        ? computeLiveCoachSnapshot(this.state, heroIdx, isHeroTurn ? 1000 : 350)
        : null;

    const showdownSeats = new Set(
      !handActive && this.state.street === 'showdown'
        ? this.state.seats.filter((s) => !s.folded && !s.sittingOut).map((s) => s.seatIndex)
        : [],
    );
    // Only show side pots when someone is actually all-in (otherwise it is just "the pot")
    const anyAllIn = this.state.seats.some((s) => s.allIn && !s.folded && !s.sittingOut);
    const displayPots =
      handActive && !anyAllIn && this.state.pot > 0
        ? [
            {
              amount: this.state.pot,
              eligibleSeats: this.state.seats.filter((s) => !s.folded && !s.sittingOut).map((s) => s.seatIndex),
            },
          ]
        : this.state.pots;

    const seatsView: PublicSeatView[] = this.state.seats.map((s) => {
      const revealCards = s.isHuman || !handActive;
      return {
        seatIndex: s.seatIndex,
        id: s.id,
        name: s.name,
        isHuman: s.isHuman,
        aiConfig: s.aiConfig,
        chips: s.chips,
        holeCards: revealCards ? s.holeCards : [],
        cardsHidden: !revealCards && s.holeCards.length === 2 && !s.folded,
        shownAtShowdown: showdownSeats.has(s.seatIndex),
        position: s.position,
        folded: s.folded,
        allIn: s.allIn,
        sittingOut: s.sittingOut,
        streetBet: s.streetBet,
        totalCommitted: s.totalCommitted,
        lastAction: s.lastAction,
        // Keep AI internal reasoning secret during live hand (only reveal tableTalk live; full thought after hand)
        lastThought: s.lastThought
          ? handActive
            ? {
                provider: s.lastThought.provider,
                latencyMs: s.lastThought.latencyMs,
                reasoning: '',
                tableTalk: s.lastThought.tableTalk,
                fallbackUsed: s.lastThought.fallbackUsed,
              }
            : s.lastThought
          : undefined,
        hud: formatHUDMetrics(s.hud),
      };
    });

    // Sanitize action log so live hand actions don't leak AI internal reasoning before hand ends
    const sanitizedActions = this.state.actions.map((a) => ({
      ...a,
      aiMeta: a.aiMeta
        ? handActive
          ? {
              provider: a.aiMeta.provider,
              latencyMs: a.aiMeta.latencyMs,
              reasoning: '',
              tableTalk: a.aiMeta.tableTalk,
              fallbackUsed: a.aiMeta.fallbackUsed,
            }
          : a.aiMeta
        : undefined,
    }));

    return {
      sessionId: this.state.sessionId,
      config: this.state.config,
      handNumber: this.state.handNumber,
      blindLevel: this.state.blindLevel,
      street: this.state.street,
      handActive,
      dealerSeatIndex: this.state.dealerSeatIndex,
      actingSeatIndex: this.state.actingSeatIndex,
      heroSeatIndex: heroIdx,
      isHeroTurn,
      isAiTurn,
      board: this.state.board,
      pot: this.state.pot,
      pots: displayPots,
      currentBet: this.state.currentBet,
      seats: seatsView,
      actions: sanitizedActions,
      winners: this.state.winners,
      currentHandAudits: this.state.currentHandAudits,
      activeScenarioId: this.state.activeScenarioId,
      activeScenarioTitle: this.state.activeScenarioTitle,
      tournament: this.getTournamentStatus(),
      reaction: this.reaction,
      legalActions,
      coachSnapshot,
      heroLeaks: diagnoseHeroLeaks(hero.hud),
      recentHands: this.handHistory.slice(0, 25),
      personas: PERSONA_LIST,
      scenarios: TRAINING_SCENARIOS.map(({ id, title, difficulty, concept, briefZh }) => ({
        id,
        title,
        difficulty,
        concept,
        briefZh,
      })),
    };
  }
}
