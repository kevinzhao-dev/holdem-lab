export type Suit = 's' | 'h' | 'd' | 'c';
export type Rank = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14;

export interface Card {
  rank: Rank;
  suit: Suit;
  code: string; // e.g., "As", "Th", "7d"
}

export type Street = 'preflop' | 'flop' | 'turn' | 'river' | 'showdown';

export type Position = 'BTN' | 'SB' | 'BB' | 'UTG' | 'HJ' | 'CO';

export type GameMode = 'cash-6max' | 'heads-up' | 'sng-6max';

export type ActionType = 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'all-in';

export type HarnessProvider = 'builtin-gto' | 'agy' | 'claude' | 'codex' | 'openai-compat';

export type PersonaId =
  | 'gto-pro'
  | 'tag-reg'
  | 'lag-crusher'
  | 'calling-station'
  | 'nit-rock'
  | 'maniac';

export interface SeatAIConfig {
  provider: HarnessProvider;
  persona: PersonaId;
  model?: string;
  effort?: 'low' | 'medium' | 'high';
  timeoutMs?: number;
}

export interface SeatHUDStats {
  handsPlayed: number;
  vpipHands: number;
  pfrHands: number;
  threeBetOpps: number;
  threeBetHands: number;
  cbetOpps: number;
  cbetHands: number;
  aggressiveActions: number; // bet + raise
  passiveCalls: number;      // call
  wentToShowdown: number;
  wonAtShowdown: number;
  sawFlop: number;
  netChips: number;
  bbWon: number;
}

export interface PlayerSeat {
  seatIndex: number;
  id: string;
  name: string;
  isHuman: boolean;
  aiConfig?: SeatAIConfig;
  chips: number;
  holeCards: Card[];
  position: Position;
  folded: boolean;
  allIn: boolean;
  sittingOut: boolean;
  /** Amount committed in the CURRENT betting round */
  streetBet: number;
  /** Total amount committed across the ENTIRE hand */
  totalCommitted: number;
  /** Whether player has already acted since the last full raise on this street */
  hasActedThisStreet: boolean;
  /** Last action displayed as table pill */
  lastAction?: string;
  /** Last AI reasoning (revealed ONLY after hand ends, or hidden during hand) */
  lastThought?: {
    provider: HarnessProvider;
    latencyMs: number;
    reasoning: string;
    tableTalk?: string;
    fallbackUsed?: boolean;
    error?: string;
  };
  hud: SeatHUDStats;
}

export interface ActionRecord {
  street: Street;
  seatIndex: number;
  playerName: string;
  position: Position;
  type: ActionType;
  amount: number;        // Chips added in this action
  totalStreetBet: number; // Player's street bet after this action
  potAfter: number;
  timestamp: number;
  aiMeta?: {
    provider: HarnessProvider;
    latencyMs: number;
    reasoning: string;
    tableTalk?: string;
    fallbackUsed?: boolean;
  };
}

export interface HandEvalResult {
  category: number;       // 0 High Card .. 8 Straight Flush
  categoryNameEn: string;
  categoryNameZh: string;
  score: number;          // Lexicographically comparable integer score
  bestFive: Card[];
  descriptionEn: string;
  descriptionZh: string;
}

export interface PotSlice {
  amount: number;
  eligibleSeats: number[];
}

export interface WinnerAward {
  seatIndex: number;
  playerName: string;
  amount: number;
  potIndex: number;
  handEval?: HandEvalResult;
  wonByFold: boolean;
}

export interface LegalActions {
  canFold: boolean;
  canCheck: boolean;
  canCall: boolean;
  callAmount: number;
  canBet: boolean;
  canRaise: boolean;
  minBetOrRaiseTo: number;
  maxBetOrRaiseTo: number;
  toCall: number;
  potSize: number;
}

export interface DecisionAudit {
  handNumber: number;
  street: Street;
  position: Position;
  holeCards: [string, string];
  board: string[];
  potBefore: number;
  toCall: number;
  heroAction: ActionType;
  heroAmount: number;
  recommendedAction: ActionType;
  recommendedSizing?: number;
  equityPct: number;
  potOddsPct: number;
  evHeroBb: number;
  evOptimalBb: number;
  evLossBb: number;
  grade: 'optimal' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';
  explanationZh: string;
  conceptTags: string[];
}

export interface HandSummary {
  handNumber: number;
  mode: GameMode;
  smallBlind: number;
  bigBlind: number;
  ante: number;
  timestamp: number;
  heroSeatIndex: number;
  heroNetChips: number;
  heroNetBb: number;
  board: Card[];
  seats: Array<{
    seatIndex: number;
    name: string;
    position: Position;
    isHuman: boolean;
    provider?: HarnessProvider;
    persona?: PersonaId;
    holeCards: Card[];
    folded: boolean;
    totalCommitted: number;
    wonAmount: number;
    handEval?: HandEvalResult;
  }>;
  actions: ActionRecord[];
  winners: WinnerAward[];
  heroAudits: DecisionAudit[];
  totalEvLossBb: number;
  /** Set when the hand was a training drill (excluded from HUD / session results) */
  scenarioTitle?: string;
}

export interface GameConfig {
  mode: GameMode;
  smallBlind: number;
  bigBlind: number;
  ante: number;
  startingStack: number;
  coachMode: boolean; // true = Live coaching hints ON, false = Real-table exam mode
  blindLevelHands: number; // SNG escalation interval
}

export interface GameState {
  sessionId: string;
  config: GameConfig;
  handNumber: number;
  blindLevel: number;
  street: Street;
  handActive: boolean;
  dealerSeatIndex: number;
  actingSeatIndex: number | null;
  deck: Card[];
  board: Card[];
  pot: number;
  pots: PotSlice[];
  currentBet: number;
  minRaiseIncrement: number;
  /** Number of raises on current street (preflop: BB counts as 1 bet, first raise = 2-bet, etc.) */
  streetRaiseCount: number;
  lastAggressorSeat: number | null;
  seats: PlayerSeat[];
  actions: ActionRecord[];
  winners: WinnerAward[];
  currentHandAudits: DecisionAudit[];
  activeScenarioId?: string;
  activeScenarioTitle?: string;
}
