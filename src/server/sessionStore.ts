import { requestAIDecision, requestDeepCoachReview, type CoachReviewResult } from '../ai/harnesses.ts';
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
  GameMode,
  GameState,
  HandSummary,
  HarnessProvider,
  PersonaId,
  PlayerSeat,
} from '../engine/types.ts';

export interface PublicSeatView {
  seatIndex: number;
  id: string;
  name: string;
  isHuman: boolean;
  aiConfig?: PlayerSeat['aiConfig'];
  chips: number;
  holeCards: PlayerSeat['holeCards']; // Masked for non-human seats while hand is active
  cardsHidden: boolean;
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
  }

  dealNextHand(): void {
    this.aiBusy = false;
    startNewHand(this.state);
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

  applyHeroAction(actionType: ActionType, amount?: number): { handSummary?: HandSummary } {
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
    if (handSummary) {
      this.handHistory.unshift(handSummary);
      if (this.handHistory.length > 50) this.handHistory.pop();
    }
    return { handSummary };
  }

  /**
   * Executes exactly ONE AI seat's turn (so UI can smoothly show live per-seat thinking).
   */
  async stepSingleAITurn(): Promise<{ acted: boolean; handSummary?: HandSummary }> {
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
      const { handSummary } = applyAction(this.state, actingIdx, decision.action, decision.amount, {
        provider: decision.provider,
        latencyMs: decision.latencyMs,
        reasoning: decision.reasoning,
        tableTalk: decision.tableTalk,
        fallbackUsed: decision.fallbackUsed,
      });
      if (handSummary) {
        this.handHistory.unshift(handSummary);
        if (this.handHistory.length > 50) this.handHistory.pop();
      }
      return { acted: true, handSummary };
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
    const coachSnapshot =
      handActive && hero.holeCards.length === 2 && !hero.folded
        ? computeLiveCoachSnapshot(this.state, heroIdx, 800)
        : null;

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
      pots: this.state.pots,
      currentBet: this.state.currentBet,
      seats: seatsView,
      actions: sanitizedActions,
      winners: this.state.winners,
      currentHandAudits: this.state.currentHandAudits,
      activeScenarioId: this.state.activeScenarioId,
      activeScenarioTitle: this.state.activeScenarioTitle,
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
