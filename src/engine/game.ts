import { randomUUID } from 'node:crypto';
import { createDeck, parseCard, shuffleDeck } from './deck.ts';
import { calculatePotSlices, resolvePots } from './pots.ts';
import type {
  ActionRecord,
  ActionType,
  Card,
  GameConfig,
  GameMode,
  GameState,
  HandSummary,
  LegalActions,
  PersonaId,
  PlayerSeat,
  Position,
  SeatAIConfig,
  SeatHUDStats,
  Street,
} from './types.ts';

export function createEmptyHUD(): SeatHUDStats {
  return {
    handsPlayed: 0,
    vpipHands: 0,
    pfrHands: 0,
    threeBetOpps: 0,
    threeBetHands: 0,
    cbetOpps: 0,
    cbetHands: 0,
    aggressiveActions: 0,
    passiveCalls: 0,
    wentToShowdown: 0,
    wonAtShowdown: 0,
    sawFlop: 0,
    netChips: 0,
    bbWon: 0,
  };
}

export interface DefaultSeatSpec {
  name: string;
  isHuman: boolean;
  aiConfig?: SeatAIConfig;
}

export const DEFAULT_6MAX_SEATS: DefaultSeatSpec[] = [
  { name: '你 (Hero)', isHuman: true },
  {
    name: 'Mia · 緊兇常客',
    isHuman: false,
    aiConfig: { provider: 'builtin-gto', persona: 'tag-reg', effort: 'low' },
  },
  {
    name: 'Leo · 鬆兇高壓',
    isHuman: false,
    aiConfig: { provider: 'builtin-gto', persona: 'lag-crusher', effort: 'low' },
  },
  {
    name: 'Ada · GTO均衡',
    isHuman: false,
    aiConfig: { provider: 'builtin-gto', persona: 'gto-pro', effort: 'low' },
  },
  {
    name: '老王 · 跟注站',
    isHuman: false,
    aiConfig: { provider: 'builtin-gto', persona: 'calling-station', effort: 'low' },
  },
  {
    name: '阿強 · 緊弱派',
    isHuman: false,
    aiConfig: { provider: 'builtin-gto', persona: 'nit-rock', effort: 'low' },
  },
];

export const DEFAULT_HU_SEATS: DefaultSeatSpec[] = [
  { name: '你 (Hero)', isHuman: true },
  {
    name: 'Ada · GTO單挑王',
    isHuman: false,
    aiConfig: { provider: 'builtin-gto', persona: 'gto-pro', effort: 'low' },
  },
];

export const SNG_BLIND_SCHEDULE: ReadonlyArray<{ sb: number; bb: number; ante: number }> = [
  { sb: 10, bb: 20, ante: 0 },
  { sb: 15, bb: 30, ante: 0 },
  { sb: 25, bb: 50, ante: 5 },
  { sb: 40, bb: 80, ante: 10 },
  { sb: 75, bb: 150, ante: 15 },
  { sb: 100, bb: 200, ante: 25 },
  { sb: 150, bb: 300, ante: 40 },
  { sb: 250, bb: 500, ante: 50 },
];

export function createDefaultConfig(mode: GameMode = 'cash-6max'): GameConfig {
  if (mode === 'sng-6max') {
    return {
      mode,
      smallBlind: 10,
      bigBlind: 20,
      ante: 0,
      startingStack: 1500,
      coachMode: true,
      blindLevelHands: 6,
    };
  }
  return {
    mode,
    smallBlind: 5,
    bigBlind: 10,
    ante: 0,
    startingStack: 1000, // 100 BB standard deep stack
    coachMode: true,
    blindLevelHands: 0,
  };
}

export function createInitialGameState(
  mode: GameMode = 'cash-6max',
  customSeats?: DefaultSeatSpec[],
): GameState {
  const config = createDefaultConfig(mode);
  const specs = customSeats ?? (mode === 'heads-up' ? DEFAULT_HU_SEATS : DEFAULT_6MAX_SEATS);

  const seats: PlayerSeat[] = specs.map((spec, idx) => ({
    seatIndex: idx,
    id: `seat-${idx}`,
    name: spec.name,
    isHuman: spec.isHuman,
    aiConfig: spec.aiConfig ? { ...spec.aiConfig } : undefined,
    chips: config.startingStack,
    holeCards: [],
    position: 'BTN',
    folded: false,
    allIn: false,
    sittingOut: false,
    streetBet: 0,
    totalCommitted: 0,
    hasActedThisStreet: false,
    hud: createEmptyHUD(),
  }));

  return {
    sessionId: randomUUID(),
    config,
    handNumber: 0,
    blindLevel: 1,
    street: 'preflop',
    handActive: false,
    dealerSeatIndex: seats.length - 1, // First hand advances dealer to seat 0 (Hero BTN) or rotates cleanly
    actingSeatIndex: null,
    deck: [],
    board: [],
    pot: 0,
    pots: [],
    currentBet: 0,
    minRaiseIncrement: config.bigBlind,
    streetRaiseCount: 0,
    lastAggressorSeat: null,
    seats,
    actions: [],
    winners: [],
    currentHandAudits: [],
  };
}

function getPositionsForCount(count: number): Position[] {
  switch (count) {
    case 2:
      return ['BTN', 'BB'];
    case 3:
      return ['BTN', 'SB', 'BB'];
    case 4:
      return ['BTN', 'SB', 'BB', 'CO'];
    case 5:
      return ['BTN', 'SB', 'BB', 'HJ', 'CO'];
    default:
      return ['BTN', 'SB', 'BB', 'UTG', 'HJ', 'CO'];
  }
}

function nextActiveSeat(seats: readonly PlayerSeat[], fromIndex: number): number {
  const n = seats.length;
  for (let step = 1; step <= n; step++) {
    const idx = (fromIndex + step) % n;
    if (!seats[idx].sittingOut) return idx;
  }
  return fromIndex;
}

function nextActionableSeat(seats: readonly PlayerSeat[], fromIndex: number): number | null {
  const n = seats.length;
  for (let step = 1; step <= n; step++) {
    const idx = (fromIndex + step) % n;
    const s = seats[idx];
    if (!s.sittingOut && !s.folded && !s.allIn) return idx;
  }
  return null;
}

function postChips(state: GameState, seat: PlayerSeat, amount: number): number {
  const actual = Math.min(seat.chips, Math.max(0, Math.floor(amount)));
  seat.chips -= actual;
  seat.streetBet += actual;
  seat.totalCommitted += actual;
  state.pot += actual;
  if (seat.chips === 0) {
    seat.allIn = true;
  }
  return actual;
}

/**
 * Starts a fresh hand, rotating the dealer button, posting blinds/antes,
 * auto-rebuying busted players in cash games, and dealing hole cards.
 */
export function startNewHand(state: GameState, forcedDealerSeat?: number): GameState {
  // Cash game auto-top-up if any player is low/busted; SNG eliminates 0-chip players
  for (const s of state.seats) {
    if (state.config.mode !== 'sng-6max') {
      if (s.chips <= 0) {
        s.chips = state.config.startingStack;
      }
      s.sittingOut = false;
    } else {
      s.sittingOut = s.chips <= 0;
    }
  }

  const activeSeats = state.seats.filter((s) => !s.sittingOut);
  if (activeSeats.length < 2) {
    // Reset SNG stacks if tournament finished
    for (const s of state.seats) {
      s.chips = state.config.startingStack;
      s.sittingOut = false;
    }
    state.blindLevel = 1;
    state.handNumber = 0;
  }

  state.handNumber += 1;
  state.activeScenarioId = undefined;
  state.activeScenarioTitle = undefined;

  // SNG blind escalation
  if (state.config.mode === 'sng-6max' && state.config.blindLevelHands > 0) {
    const levelIdx = Math.min(
      SNG_BLIND_SCHEDULE.length - 1,
      Math.floor((state.handNumber - 1) / state.config.blindLevelHands),
    );
    state.blindLevel = levelIdx + 1;
    state.config.smallBlind = SNG_BLIND_SCHEDULE[levelIdx].sb;
    state.config.bigBlind = SNG_BLIND_SCHEDULE[levelIdx].bb;
    state.config.ante = SNG_BLIND_SCHEDULE[levelIdx].ante;
  }

  // Advance dealer button
  if (typeof forcedDealerSeat === 'number' && !state.seats[forcedDealerSeat]?.sittingOut) {
    state.dealerSeatIndex = forcedDealerSeat;
  } else {
    state.dealerSeatIndex = nextActiveSeat(state.seats, state.dealerSeatIndex);
  }

  // Assign positions clockwise from dealer
  const activeOrdered: PlayerSeat[] = [];
  let cursor = state.dealerSeatIndex;
  for (let i = 0; i < state.seats.length; i++) {
    const s = state.seats[cursor];
    if (!s.sittingOut) activeOrdered.push(s);
    cursor = (cursor + 1) % state.seats.length;
  }

  const posLabels = getPositionsForCount(activeOrdered.length);
  activeOrdered.forEach((seat, idx) => {
    seat.position = posLabels[idx] ?? 'UTG';
  });

  // Reset hand state
  state.deck = shuffleDeck(createDeck());
  state.board = [];
  state.pot = 0;
  state.pots = [];
  state.street = 'preflop';
  state.handActive = true;
  state.currentBet = 0;
  state.minRaiseIncrement = state.config.bigBlind;
  state.streetRaiseCount = 0;
  state.lastAggressorSeat = null;
  state.actions = [];
  state.winners = [];
  state.currentHandAudits = [];

  for (const s of state.seats) {
    s.holeCards = [];
    s.folded = s.sittingOut;
    s.allIn = false;
    s.streetBet = 0;
    s.totalCommitted = 0;
    s.hasActedThisStreet = false;
    s.lastAction = undefined;
    s.lastThought = undefined;
  }

  // Post Antes
  if (state.config.ante > 0) {
    for (const s of activeOrdered) {
      const antePosted = Math.min(s.chips, state.config.ante);
      s.chips -= antePosted;
      s.totalCommitted += antePosted;
      state.pot += antePosted;
      if (s.chips === 0) s.allIn = true;
    }
  }

  // Identify SB and BB seats (Heads-Up rule: Dealer IS SB)
  const sbSeat = activeOrdered.length === 2 ? activeOrdered[0] : activeOrdered[1];
  const bbSeat = activeOrdered.length === 2 ? activeOrdered[1] : activeOrdered[2];

  const sbPosted = postChips(state, sbSeat, state.config.smallBlind);
  sbSeat.lastAction = `SB ${sbPosted}`;
  const bbPosted = postChips(state, bbSeat, state.config.bigBlind);
  bbSeat.lastAction = `BB ${bbPosted}`;

  state.currentBet = Math.max(sbSeat.streetBet, bbSeat.streetBet);
  state.minRaiseIncrement = state.config.bigBlind;
  state.streetRaiseCount = 1; // Big blind is the 1-bet

  // Deal 2 hole cards to each active seat
  for (let round = 0; round < 2; round++) {
    for (const s of activeOrdered) {
      s.holeCards.push(state.deck.pop()!);
    }
  }

  state.pots = calculatePotSlices(state.seats);

  // First to act preflop:
  // Heads-Up: BTN/SB acts first. 3+: seat after BB acts first.
  const firstToAct =
    activeOrdered.length === 2
      ? !sbSeat.allIn
        ? sbSeat.seatIndex
        : nextActionableSeat(state.seats, sbSeat.seatIndex)
      : nextActionableSeat(state.seats, bbSeat.seatIndex);

  state.actingSeatIndex = firstToAct;

  // Edge case: blinds put everyone all-in
  if (shouldAutoRunout(state)) {
    runoutToShowdown(state);
  }

  return state;
}

export interface ScenarioSetup {
  id: string;
  title: string;
  dealerSeatIndex: number;
  heroHoleCards: [string, string];
  villainCards?: Record<number, [string, string]>;
  board?: string[];
  street: Street;
  pot: number;
  currentBet: number;
  heroSeatIndex: number;
  seatOverrides?: Record<
    number,
    {
      chips?: number;
      folded?: boolean;
      streetBet?: number;
      totalCommitted?: number;
      lastAction?: string;
      hasActedThisStreet?: boolean;
    }
  >;
  priorActions?: Array<{
    street: Street;
    seatIndex: number;
    type: ActionType;
    amount: number;
    totalStreetBet: number;
    potAfter: number;
  }>;
}

/**
 * Loads a deterministic teaching scenario directly into a playable hand!
 */
export function startScenarioHand(state: GameState, setup: ScenarioSetup): GameState {
  startNewHand(state, setup.dealerSeatIndex);
  state.activeScenarioId = setup.id;
  state.activeScenarioTitle = setup.title;

  const usedCodes = new Set<string>();
  const takeSpecific = (code: string): Card => {
    const parsed = parseCard(code);
    usedCodes.add(parsed.code);
    return parsed;
  };

  // Assign deterministic hero & villain cards and board
  const heroSeat = state.seats[setup.heroSeatIndex];
  heroSeat.holeCards = [takeSpecific(setup.heroHoleCards[0]), takeSpecific(setup.heroHoleCards[1])];

  if (setup.villainCards) {
    for (const [seatKey, pair] of Object.entries(setup.villainCards)) {
      const idx = Number(seatKey);
      if (state.seats[idx]) {
        state.seats[idx].holeCards = [takeSpecific(pair[0]), takeSpecific(pair[1])];
      }
    }
  }

  const fixedBoard = (setup.board ?? []).map(takeSpecific);
  // Rebuild clean shuffled remaining deck excluding fixed cards
  const remaining = shuffleDeck(createDeck().filter((c) => !usedCodes.has(c.code)));
  // Re-deal any non-specified seats cleanly from remaining deck
  for (const s of state.seats) {
    if (s.seatIndex === setup.heroSeatIndex) continue;
    if (setup.villainCards && setup.villainCards[s.seatIndex]) continue;
    if (!s.sittingOut) {
      s.holeCards = [remaining.pop()!, remaining.pop()!];
    }
  }
  state.deck = remaining;
  state.board = fixedBoard;
  state.street = setup.street;
  state.pot = setup.pot;
  state.currentBet = setup.currentBet;
  state.minRaiseIncrement = Math.max(state.config.bigBlind, setup.currentBet);
  state.streetRaiseCount = setup.currentBet > state.config.bigBlind ? 2 : 1;

  // Reset seats to clean baseline before applying overrides
  for (const s of state.seats) {
    s.chips = state.config.startingStack;
    s.folded = false;
    s.allIn = false;
    s.streetBet = 0;
    s.totalCommitted = 0;
    s.hasActedThisStreet = false;
    s.lastAction = undefined;
  }

  if (setup.seatOverrides) {
    for (const [seatKey, ov] of Object.entries(setup.seatOverrides)) {
      const s = state.seats[Number(seatKey)];
      if (!s) continue;
      if (typeof ov.chips === 'number') s.chips = ov.chips;
      if (typeof ov.folded === 'boolean') s.folded = ov.folded;
      if (typeof ov.streetBet === 'number') s.streetBet = ov.streetBet;
      if (typeof ov.totalCommitted === 'number') s.totalCommitted = ov.totalCommitted;
      if (typeof ov.lastAction === 'string') s.lastAction = ov.lastAction;
      if (typeof ov.hasActedThisStreet === 'boolean') {
        s.hasActedThisStreet = ov.hasActedThisStreet;
      }
    }
  }

  // Ensure pot matches totalCommitted across seats
  const committedSum = state.seats.reduce((acc, s) => acc + s.totalCommitted, 0);
  if (committedSum > 0) {
    state.pot = committedSum;
  }
  state.pots = calculatePotSlices(state.seats);

  state.actions = (setup.priorActions ?? []).map((a) => ({
    ...a,
    playerName: state.seats[a.seatIndex]?.name ?? `Seat ${a.seatIndex}`,
    position: state.seats[a.seatIndex]?.position ?? 'UTG',
    timestamp: Date.now(),
  }));

  state.actingSeatIndex = setup.heroSeatIndex;
  return state;
}

/**
 * Computes exact legal actions and bet/raise bounds for the currently acting seat.
 */
export function getLegalActions(state: GameState, seatIndex?: number): LegalActions {
  const idx = seatIndex ?? state.actingSeatIndex;
  if (idx === null || idx === undefined || !state.handActive) {
    return {
      canFold: false,
      canCheck: false,
      canCall: false,
      callAmount: 0,
      canBet: false,
      canRaise: false,
      minBetOrRaiseTo: 0,
      maxBetOrRaiseTo: 0,
      toCall: 0,
      potSize: state.pot,
    };
  }

  const seat = state.seats[idx];
  const toCall = Math.max(0, state.currentBet - seat.streetBet);
  const maxBetOrRaiseTo = seat.streetBet + seat.chips;

  const canCheck = toCall === 0;
  const canFold = toCall > 0; // Allow fold only when facing a bet (standard good UX)
  const canCall = toCall > 0 && seat.chips > 0;
  const callAmount = Math.min(toCall, seat.chips);

  // Can we bet (if currentBet == 0) or raise (if currentBet > 0)?
  // Note: If another player went all-in for an under-raise and THIS player already acted,
  // action is NOT re-opened for raising!
  const otherCanAct = state.seats.some(
    (s) => s.seatIndex !== idx && !s.sittingOut && !s.folded && !s.allIn,
  );
  const actionReopened = !seat.hasActedThisStreet;

  let canBet = false;
  let canRaise = false;
  let minBetOrRaiseTo = 0;

  if (state.currentBet === 0 && seat.chips > 0 && otherCanAct) {
    canBet = true;
    minBetOrRaiseTo = Math.min(state.config.bigBlind, maxBetOrRaiseTo);
  } else if (state.currentBet > 0 && seat.chips > toCall && otherCanAct && actionReopened) {
    canRaise = true;
    minBetOrRaiseTo = Math.min(
      state.currentBet + Math.max(state.minRaiseIncrement, state.config.bigBlind),
      maxBetOrRaiseTo,
    );
  }

  return {
    canFold,
    canCheck,
    canCall,
    callAmount,
    canBet,
    canRaise,
    minBetOrRaiseTo,
    maxBetOrRaiseTo,
    toCall,
    potSize: state.pot,
  };
}

/**
 * Applies a player action (human or AI) and transitions streets / showdown automatically.
 * For 'bet' and 'raise', `amount` is the TOTAL street bet target (e.g., raise TO 30).
 */
export function applyAction(
  state: GameState,
  seatIndex: number,
  actionType: ActionType,
  targetTotalBet?: number,
  aiMeta?: ActionRecord['aiMeta'],
): { state: GameState; handSummary?: HandSummary } {
  if (!state.handActive) {
    throw new Error('No active hand');
  }
  if (state.actingSeatIndex !== seatIndex) {
    throw new Error(`Not seat ${seatIndex}'s turn (acting: ${state.actingSeatIndex})`);
  }

  const seat = state.seats[seatIndex];
  const legal = getLegalActions(state, seatIndex);
  let normalizedType: ActionType = actionType;
  let addedChips = 0;

  // Normalize all-in cleanly
  if (normalizedType === 'all-in') {
    if (legal.canBet) {
      normalizedType = 'bet';
      targetTotalBet = legal.maxBetOrRaiseTo;
    } else if (legal.canRaise) {
      normalizedType = 'raise';
      targetTotalBet = legal.maxBetOrRaiseTo;
    } else if (legal.canCall) {
      normalizedType = 'call';
    } else {
      normalizedType = 'check';
    }
  }

  if (normalizedType === 'fold') {
    if (!legal.canFold && legal.canCheck) {
      // Protect against accidental fold when checking is free
      normalizedType = 'check';
    } else {
      seat.folded = true;
      seat.hasActedThisStreet = true;
      seat.lastAction = 'Fold';
    }
  }

  if (normalizedType === 'check') {
    if (!legal.canCheck) {
      throw new Error('Cannot check when facing a bet');
    }
    seat.hasActedThisStreet = true;
    seat.lastAction = 'Check';
  } else if (normalizedType === 'call') {
    if (!legal.canCall) {
      if (legal.canCheck) {
        normalizedType = 'check';
        seat.hasActedThisStreet = true;
        seat.lastAction = 'Check';
      } else {
        throw new Error('Cannot call');
      }
    } else {
      addedChips = postChips(state, seat, legal.callAmount);
      seat.hasActedThisStreet = true;
      seat.lastAction = seat.allIn ? `All-In ${seat.streetBet}` : `Call ${addedChips}`;
    }
  } else if (normalizedType === 'bet') {
    if (!legal.canBet) {
      throw new Error('Cannot bet in current state');
    }
    const desired = Math.round(targetTotalBet ?? legal.minBetOrRaiseTo);
    const clamped = Math.max(legal.minBetOrRaiseTo, Math.min(legal.maxBetOrRaiseTo, desired));
    const delta = clamped - seat.streetBet;
    addedChips = postChips(state, seat, delta);
    state.currentBet = seat.streetBet;
    state.minRaiseIncrement = Math.max(state.config.bigBlind, seat.streetBet);
    state.streetRaiseCount = 1;
    state.lastAggressorSeat = seatIndex;
    for (const s of state.seats) {
      if (!s.folded && !s.allIn && !s.sittingOut) s.hasActedThisStreet = false;
    }
    seat.hasActedThisStreet = true;
    seat.lastAction = seat.allIn ? `All-In ${seat.streetBet}` : `Bet ${seat.streetBet}`;
  } else if (normalizedType === 'raise') {
    if (!legal.canRaise) {
      // Fallback safely to call if under-raise capped action
      if (legal.canCall) {
        normalizedType = 'call';
        addedChips = postChips(state, seat, legal.callAmount);
        seat.hasActedThisStreet = true;
        seat.lastAction = seat.allIn ? `All-In ${seat.streetBet}` : `Call ${addedChips}`;
      } else {
        throw new Error('Cannot raise in current state');
      }
    } else {
      const desired = Math.round(targetTotalBet ?? legal.minBetOrRaiseTo);
      const clamped = Math.max(legal.minBetOrRaiseTo, Math.min(legal.maxBetOrRaiseTo, desired));
      const raiseDelta = clamped - state.currentBet;
      const isFullRaise = raiseDelta >= state.minRaiseIncrement;

      const delta = clamped - seat.streetBet;
      addedChips = postChips(state, seat, delta);

      if (seat.streetBet > state.currentBet) {
        state.currentBet = seat.streetBet;
        state.streetRaiseCount += 1;
        state.lastAggressorSeat = seatIndex;
        if (isFullRaise) {
          state.minRaiseIncrement = raiseDelta;
          for (const s of state.seats) {
            if (!s.folded && !s.allIn && !s.sittingOut) s.hasActedThisStreet = false;
          }
        }
      }
      seat.hasActedThisStreet = true;
      seat.lastAction = seat.allIn ? `All-In ${seat.streetBet}` : `Raise ${seat.streetBet}`;
    }
  }

  state.pots = calculatePotSlices(state.seats);

  const record: ActionRecord = {
    street: state.street,
    seatIndex,
    playerName: seat.name,
    position: seat.position,
    type: seat.allIn && (normalizedType === 'bet' || normalizedType === 'raise') ? 'all-in' : normalizedType,
    amount: addedChips,
    totalStreetBet: seat.streetBet,
    potAfter: state.pot,
    timestamp: Date.now(),
    aiMeta,
  };
  state.actions.push(record);

  if (aiMeta) {
    seat.lastThought = {
      provider: aiMeta.provider,
      latencyMs: aiMeta.latencyMs,
      reasoning: aiMeta.reasoning,
      tableTalk: aiMeta.tableTalk,
      fallbackUsed: aiMeta.fallbackUsed,
    };
  }

  // Check if everyone else folded
  const remainingUnfolded = state.seats.filter((s) => !s.sittingOut && !s.folded);
  if (remainingUnfolded.length <= 1) {
    const summary = finishHand(state);
    return { state, handSummary: summary };
  }

  // Check if current betting round is complete
  if (isBettingRoundComplete(state)) {
    if (state.street === 'river' || shouldAutoRunout(state)) {
      const summary = runoutToShowdown(state);
      return { state, handSummary: summary };
    }
    advanceStreet(state);
    return { state };
  }

  // Advance to next actionable seat
  state.actingSeatIndex = nextActionableSeat(state.seats, seatIndex);
  if (state.actingSeatIndex === null) {
    const summary = runoutToShowdown(state);
    return { state, handSummary: summary };
  }

  return { state };
}

function isBettingRoundComplete(state: GameState): boolean {
  const activeNotFolded = state.seats.filter((s) => !s.sittingOut && !s.folded);
  const canStillAct = activeNotFolded.filter((s) => !s.allIn);
  if (canStillAct.length === 0) return true;

  for (const s of canStillAct) {
    if (!s.hasActedThisStreet) return false;
    if (s.streetBet < state.currentBet) return false;
  }
  return true;
}

function shouldAutoRunout(state: GameState): boolean {
  const activeNotFolded = state.seats.filter((s) => !s.sittingOut && !s.folded);
  if (activeNotFolded.length <= 1) return false;
  const canBet = activeNotFolded.filter((s) => !s.allIn);
  if (canBet.length === 0) return true;
  if (canBet.length === 1 && canBet[0].streetBet >= state.currentBet) return true;
  return false;
}

function advanceStreet(state: GameState): void {
  const nextMap: Record<Street, Street> = {
    preflop: 'flop',
    flop: 'turn',
    turn: 'river',
    river: 'showdown',
    showdown: 'showdown',
  };
  const nextStreet = nextMap[state.street];
  state.street = nextStreet;

  if (nextStreet === 'flop') {
    state.board.push(state.deck.pop()!, state.deck.pop()!, state.deck.pop()!);
  } else if (nextStreet === 'turn' || nextStreet === 'river') {
    state.board.push(state.deck.pop()!);
  }

  state.currentBet = 0;
  state.minRaiseIncrement = state.config.bigBlind;
  state.streetRaiseCount = 0;
  state.lastAggressorSeat = null;

  for (const s of state.seats) {
    s.streetBet = 0;
    s.hasActedThisStreet = false;
    if (!s.folded && !s.allIn && !s.sittingOut) {
      s.lastAction = undefined;
    }
  }

  // First postflop actor is first active seat clockwise from dealer
  state.actingSeatIndex = nextActionableSeat(state.seats, state.dealerSeatIndex);
}

function runoutToShowdown(state: GameState): HandSummary {
  while (state.board.length < 5) {
    state.board.push(state.deck.pop()!);
  }
  state.street = 'showdown';
  return finishHand(state);
}

function finishHand(state: GameState): HandSummary {
  const { pots, awards, handEvals } = resolvePots(
    state.seats,
    state.board,
    state.dealerSeatIndex,
  );
  state.pots = pots;
  state.winners = awards;
  state.handActive = false;
  state.actingSeatIndex = null;
  if (state.seats.filter((s) => !s.sittingOut && !s.folded).length > 1) {
    state.street = 'showdown';
  }

  // Credit chips to winners
  const wonBySeat = new Map<number, number>();
  for (const a of awards) {
    const seat = state.seats[a.seatIndex];
    seat.chips += a.amount;
    wonBySeat.set(a.seatIndex, (wonBySeat.get(a.seatIndex) ?? 0) + a.amount);
  }

  // Update accurate HUD stats for every active seat in this hand (training drills don't count)
  if (!state.activeScenarioId) {
    updateHUDStats(state, wonBySeat);
  }

  const heroSeat = state.seats.find((s) => s.isHuman) ?? state.seats[0];
  const heroWon = wonBySeat.get(heroSeat.seatIndex) ?? 0;
  const heroNetChips = heroWon - heroSeat.totalCommitted;
  const heroNetBb = Number((heroNetChips / state.config.bigBlind).toFixed(2));
  const totalEvLossBb = Number(
    state.currentHandAudits.reduce((acc, a) => acc + a.evLossBb, 0).toFixed(2),
  );

  return {
    handNumber: state.handNumber,
    mode: state.config.mode,
    smallBlind: state.config.smallBlind,
    bigBlind: state.config.bigBlind,
    ante: state.config.ante,
    timestamp: Date.now(),
    heroSeatIndex: heroSeat.seatIndex,
    heroNetChips,
    heroNetBb,
    board: [...state.board],
    seats: state.seats
      .filter((s) => !s.sittingOut)
      .map((s) => ({
        seatIndex: s.seatIndex,
        name: s.name,
        position: s.position,
        isHuman: s.isHuman,
        provider: s.aiConfig?.provider,
        persona: s.aiConfig?.persona,
        holeCards: [...s.holeCards],
        folded: s.folded,
        totalCommitted: s.totalCommitted,
        wonAmount: wonBySeat.get(s.seatIndex) ?? 0,
        handEval: handEvals.get(s.seatIndex),
      })),
    actions: [...state.actions],
    winners: [...awards],
    heroAudits: [...state.currentHandAudits],
    totalEvLossBb,
    scenarioTitle: state.activeScenarioTitle,
  };
}

function updateHUDStats(state: GameState, wonBySeat: Map<number, number>): void {
  const preflopActions = state.actions.filter((a) => a.street === 'preflop');
  const flopActions = state.actions.filter((a) => a.street === 'flop');
  const postflopActions = state.actions.filter((a) => a.street !== 'preflop');

  // Identify preflop aggressor (last preflop raiser)
  let pfrSeat: number | null = null;
  let raiseCount = 0;
  const facedOpenRaise = new Set<number>();
  const didThreeBet = new Set<number>();

  for (const a of preflopActions) {
    if (raiseCount === 1 && !facedOpenRaise.has(a.seatIndex)) {
      facedOpenRaise.add(a.seatIndex);
    }
    if (a.type === 'raise' || a.type === 'all-in') {
      raiseCount += 1;
      pfrSeat = a.seatIndex;
      if (raiseCount === 2) {
        didThreeBet.add(a.seatIndex);
      }
    }
  }

  const sawFlop = state.board.length >= 3;
  const reachedShowdown =
    state.seats.filter((s) => !s.sittingOut && !s.folded).length > 1 && state.board.length === 5;

  for (const seat of state.seats) {
    if (seat.sittingOut) continue;
    const h = seat.hud;
    h.handsPlayed += 1;

    const myPre = preflopActions.filter((a) => a.seatIndex === seat.seatIndex);
    const didVpip = myPre.some(
      (a) => a.type === 'call' || a.type === 'bet' || a.type === 'raise' || a.type === 'all-in',
    );
    const didPfr = myPre.some((a) => a.type === 'raise' || a.type === 'all-in');

    if (didVpip) h.vpipHands += 1;
    if (didPfr) h.pfrHands += 1;
    if (facedOpenRaise.has(seat.seatIndex)) h.threeBetOpps += 1;
    if (didThreeBet.has(seat.seatIndex)) h.threeBetHands += 1;

    const myFlop = flopActions.filter((a) => a.seatIndex === seat.seatIndex);
    const reachedFlop =
      sawFlop && (!seat.folded || flopActions.some((a) => a.seatIndex === seat.seatIndex));
    if (reachedFlop) h.sawFlop += 1;

    if (sawFlop && pfrSeat === seat.seatIndex && myFlop.length > 0) {
      // C-bet opp if no one bet before hero on flop
      const firstFlopBetIdx = flopActions.findIndex(
        (a) => a.type === 'bet' || a.type === 'all-in',
      );
      const myFirstFlopIdx = flopActions.findIndex((a) => a.seatIndex === seat.seatIndex);
      if (firstFlopBetIdx === -1 || firstFlopBetIdx >= myFirstFlopIdx) {
        h.cbetOpps += 1;
        if (myFlop[0].type === 'bet' || myFlop[0].type === 'all-in') {
          h.cbetHands += 1;
        }
      }
    }

    for (const a of postflopActions) {
      if (a.seatIndex !== seat.seatIndex) continue;
      if (a.type === 'bet' || a.type === 'raise' || a.type === 'all-in') {
        h.aggressiveActions += 1;
      } else if (a.type === 'call') {
        h.passiveCalls += 1;
      }
    }

    if (reachedShowdown && !seat.folded) {
      h.wentToShowdown += 1;
      if ((wonBySeat.get(seat.seatIndex) ?? 0) > 0) {
        h.wonAtShowdown += 1;
      }
    }

    const net = (wonBySeat.get(seat.seatIndex) ?? 0) - seat.totalCommitted;
    h.netChips += net;
    h.bbWon = Number((h.bbWon + net / state.config.bigBlind).toFixed(2));
  }
}

export function formatHUDMetrics(hud: SeatHUDStats) {
  const hp = Math.max(1, hud.handsPlayed);
  const vpip = Math.round((hud.vpipHands / hp) * 100);
  const pfr = Math.round((hud.pfrHands / hp) * 100);
  const threeBet =
    hud.threeBetOpps > 0 ? Math.round((hud.threeBetHands / hud.threeBetOpps) * 100) : 0;
  const cbet = hud.cbetOpps > 0 ? Math.round((hud.cbetHands / hud.cbetOpps) * 100) : 0;
  const af =
    hud.passiveCalls > 0
      ? Number((hud.aggressiveActions / hud.passiveCalls).toFixed(2))
      : hud.aggressiveActions > 0
        ? hud.aggressiveActions
        : 0;
  const wtsd = hud.sawFlop > 0 ? Math.round((hud.wentToShowdown / hud.sawFlop) * 100) : 0;
  const wsd =
    hud.wentToShowdown > 0 ? Math.round((hud.wonAtShowdown / hud.wentToShowdown) * 100) : 0;
  const bbPer100 = hud.handsPlayed > 0 ? Number(((hud.bbWon / hud.handsPlayed) * 100).toFixed(1)) : 0;

  return {
    handsPlayed: hud.handsPlayed,
    vpip,
    pfr,
    threeBet,
    cbet,
    af,
    wtsd,
    wsd,
    bbPer100,
    netChips: hud.netChips,
    bbWon: hud.bbWon,
  };
}
