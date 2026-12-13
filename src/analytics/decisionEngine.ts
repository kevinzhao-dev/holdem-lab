import { getLegalActions } from '../engine/game.ts';
import type { ActionType, Card, GameState, Position } from '../engine/types.ts';
import {
  equityVsRanges,
  inferSeatRange,
  isInPosition,
  rangeToMatrix,
  topOfRange,
  type RangeEquityResult,
  type RangeEstimate,
  type WeightedRange,
} from './rangeModel.ts';
import { detectDrawsAndOuts } from './equity.ts';

/**
 * Decision engine: estimates the expected value (in BB) of every sensible action for a seat,
 * using equity against public-information ranges and a Minimum-Defense-Frequency model for
 * how often opponents fold to a bet.
 *
 * EV conventions (relative to folding right now = 0; chips already in the pot are sunk):
 *   check  = R · eq · pot
 *   call   = R · eq · (pot + call) − call
 *   bet/raise to X (adding A):
 *          = P(all fold) · pot + P(called) · (R' · eq_vs_calling_range · (pot + A + villainCall) − A)
 * where R is an equity-realization factor (out of position realizes less), and opponents are
 * assumed to defend their strongest hands at MDF = pot / (pot + A).
 */

export interface MadeHandClass {
  tier: 'monster' | 'strong' | 'medium' | 'weak' | 'air';
  labelZh: string;
}

const RANK_ZH: Record<number, string> = {
  14: 'A', 13: 'K', 12: 'Q', 11: 'J', 10: 'T', 9: '9', 8: '8', 7: '7', 6: '6', 5: '5', 4: '4', 3: '3', 2: '2',
};

/**
 * Classifies hero's made hand RELATIVE to the board (e.g. "board two pair" is not hero's two pair).
 */
export function classifyMadeHand(hole: readonly Card[], board: readonly Card[]): MadeHandClass {
  if (hole.length < 2 || board.length < 3) return { tier: 'air', labelZh: '翻前' };
  const [a, b] = hole;
  const boardRanks = board.map((c) => c.rank).sort((x, y) => y - x);
  const uniqBoard = Array.from(new Set(boardRanks));
  const boardCount = new Map<number, number>();
  for (const r of boardRanks) boardCount.set(r, (boardCount.get(r) ?? 0) + 1);
  const all = [...hole, ...board];

  // Flush / straight detection with hero participation
  const suitCount = new Map<string, number>();
  for (const c of all) suitCount.set(c.suit, (suitCount.get(c.suit) ?? 0) + 1);
  const flushSuit = Array.from(suitCount.entries()).find(([, n]) => n >= 5)?.[0];
  const heroInFlush = flushSuit && (a.suit === flushSuit || b.suit === flushSuit);
  const boardFlushCount = flushSuit ? board.filter((c) => c.suit === flushSuit).length : 0;

  const straightHigh = (ranks: number[]): number => {
    let mask = 0;
    for (const r of ranks) {
      mask |= 1 << r;
      if (r === 14) mask |= 1 << 1;
    }
    for (let h = 14; h >= 5; h--) {
      const w = 0b11111 << (h - 4);
      if ((mask & w) === w) return h;
    }
    return 0;
  };
  const sHigh = straightHigh(all.map((c) => c.rank));
  const boardStraight = straightHigh(boardRanks);

  const quadsOrBoat = (() => {
    const cnt = new Map<number, number>();
    for (const c of all) cnt.set(c.rank, (cnt.get(c.rank) ?? 0) + 1);
    const vals = Array.from(cnt.values()).sort((x, y) => y - x);
    return vals[0] >= 4 || (vals[0] >= 3 && vals[1] >= 2);
  })();
  const boardBoat = (() => {
    const vals = Array.from(boardCount.values()).sort((x, y) => y - x);
    return vals[0] >= 4 || (vals[0] >= 3 && (vals[1] ?? 0) >= 2);
  })();

  if (quadsOrBoat && !boardBoat) return { tier: 'monster', labelZh: '葫蘆以上 (Full House+)' };
  if (heroInFlush) {
    const heroFlushHigh = Math.max(...hole.filter((c) => c.suit === flushSuit).map((c) => c.rank));
    if (boardFlushCount >= 4 && heroFlushHigh < 12) return { tier: 'medium', labelZh: '小同花（公牌四同花）' };
    return { tier: heroFlushHigh >= 13 ? 'monster' : 'strong', labelZh: heroFlushHigh === 14 ? '堅果同花 (Nut Flush)' : '同花 (Flush)' };
  }
  if (sHigh > 0 && sHigh > boardStraight) {
    return { tier: flushSuit || boardFlushCount >= 3 ? 'strong' : 'monster', labelZh: `順子 (${RANK_ZH[sHigh]} high Straight)` };
  }

  const pocketPair = a.rank === b.rank;
  // Sets / trips
  if (pocketPair && boardCount.get(a.rank) === 1) return { tier: 'monster', labelZh: `暗三條 Set (${RANK_ZH[a.rank]})` };
  for (const h of hole) {
    if (boardCount.get(h.rank) === 2) {
      const kicker = h === a ? b.rank : a.rank;
      return { tier: 'strong', labelZh: `三條 Trips (${RANK_ZH[h.rank]}，踢腳 ${RANK_ZH[kicker]})` };
    }
  }

  // Two pair using both hole cards
  const aPairs = boardCount.has(a.rank);
  const bPairs = boardCount.has(b.rank);
  if (!pocketPair && aPairs && bPairs) {
    const topTwo = a.rank === uniqBoard[0] || b.rank === uniqBoard[0];
    return { tier: topTwo ? 'monster' : 'strong', labelZh: topTwo ? '頂兩對 (Top Two Pair)' : '兩對 (Two Pair)' };
  }

  const boardPaired = Array.from(boardCount.values()).some((n) => n >= 2);

  if (pocketPair) {
    if (a.rank > uniqBoard[0]) {
      return { tier: boardPaired ? 'medium' : 'strong', labelZh: `超對 Overpair (${RANK_ZH[a.rank]}${RANK_ZH[a.rank]})` };
    }
    if (a.rank > (uniqBoard[1] ?? 0)) return { tier: 'medium', labelZh: `中間口袋對 (${RANK_ZH[a.rank]}${RANK_ZH[a.rank]})` };
    return { tier: 'weak', labelZh: `小口袋對 (${RANK_ZH[a.rank]}${RANK_ZH[a.rank]})` };
  }

  const paired = aPairs ? a : bPairs ? b : null;
  if (paired) {
    const kicker = paired === a ? b.rank : a.rank;
    if (paired.rank === uniqBoard[0]) {
      const goodKicker = kicker >= 11 || (paired.rank === 14 && kicker >= 10);
      return {
        tier: goodKicker && !boardPaired ? 'strong' : 'medium',
        labelZh: `頂對 Top Pair (${RANK_ZH[paired.rank]}，踢腳 ${RANK_ZH[kicker]})`,
      };
    }
    if (paired.rank === uniqBoard[1]) return { tier: 'medium', labelZh: `第二對 Second Pair (${RANK_ZH[paired.rank]})` };
    if (paired.rank === uniqBoard[uniqBoard.length - 1]) return { tier: 'weak', labelZh: `底對 Bottom Pair (${RANK_ZH[paired.rank]})` };
    return { tier: 'weak', labelZh: `弱對 Weak Pair (${RANK_ZH[paired.rank]})` };
  }

  const high = Math.max(a.rank, b.rank);
  if (high === 14) return { tier: 'weak', labelZh: 'A 高牌 (Ace High)' };
  return { tier: 'air', labelZh: `${RANK_ZH[high]} 高牌（未成牌）` };
}

export interface ActionOption {
  action: ActionType;
  amount?: number;
  labelZh: string;
  evBb: number;
  foldEqPct?: number;
  eqWhenCalledPct?: number;
}

export interface VillainSummary {
  seatIndex: number;
  name: string;
  position: Position;
  lineZh: string;
  widthPct: number;
}

export interface DecisionAnalysis {
  equity: RangeEquityResult;
  villains: VillainSummary[];
  primaryVillain: (VillainSummary & { matrix: Array<{ notation: string; w: number }> }) | null;
  options: ActionOption[];
  best: ActionOption;
  /** Actions whose EV is within tolerance of the best one (a "mixed" GTO-style spot). */
  mixedActions: ActionType[];
  inPosition: boolean;
  realization: number;
}

interface Ctx {
  state: GameState;
  seatIndex: number;
  hero: Card[];
  board: Card[];
  pot: number;
  bb: number;
  heroStreetBet: number;
  estimates: RangeEstimate[];
  deciders: RangeEstimate[];
  allInOpps: RangeEstimate[];
  realization: number;
  iterations: number;
}

function preflopOpponents(state: GameState, seatIndex: number): number[] {
  const others = state.seats.filter((s) => s.seatIndex !== seatIndex && !s.sittingOut && !s.folded);
  const voluntary = new Set(
    state.actions
      .filter((a) => a.street === 'preflop' && (a.type === 'raise' || a.type === 'call' || a.type === 'all-in' || a.type === 'bet'))
      .map((a) => a.seatIndex),
  );
  const contestants = others.filter((s) => voluntary.has(s.seatIndex)).map((s) => s.seatIndex);
  if (contestants.length > 0) return contestants;
  // Unopened pot: treat the big blind (or the remaining blind) as the opponent that defends
  const bbSeat = others.find((s) => s.position === 'BB') ?? others[others.length - 1];
  return bbSeat ? [bbSeat.seatIndex] : [];
}

function aggressiveEV(ctx: Ctx, betTo: number, equityAllInOnly: number): ActionOption & { pFold: number } {
  const { state, pot, bb, heroStreetBet, board } = ctx;
  const legal = getLegalActions(state, ctx.seatIndex);
  const added = Math.max(0, betTo - heroStreetBet);
  const n = Math.max(1, ctx.deciders.length);
  // Collective defend frequency: at least MDF = pot / (pot + added), and more when the caller's
  // own price is cheap (e.g. facing a small raise they only need ~25% equity to continue).
  const mdf = pot / Math.max(1, pot + added);
  const avgDeciderBet = ctx.deciders.length
    ? ctx.deciders.reduce((acc, e) => acc + state.seats[e.seatIndex].streetBet, 0) / ctx.deciders.length
    : 0;
  const callPrice = Math.max(0, betTo - avgDeciderBet);
  const reqEq = callPrice / Math.max(1, pot + added + callPrice);
  const collective = Math.min(0.95, Math.max(mdf, 1 - 1.3 * reqEq));
  const alpha = 1 - collective;
  const defend = 1 - Math.pow(alpha, 1 / n);

  const callingRanges: WeightedRange[] = [
    ...ctx.deciders.map((e) => topOfRange(e.range, board, Math.max(0.05, defend))),
    ...ctx.allInOpps.map((e) => e.range),
  ];
  const eqC = equityVsRanges(ctx.hero, board, callingRanges, Math.round(ctx.iterations * 0.55)).equityPct / 100;

  const villainStreetBets = ctx.deciders.map((e) => state.seats[e.seatIndex].streetBet);
  const avgVillainBet = villainStreetBets.length
    ? villainStreetBets.reduce((x, y) => x + y, 0) / villainStreetBets.length
    : 0;
  const villainCall = Math.max(0, Math.min(betTo - avgVillainBet, ...ctx.deciders.map((e) => state.seats[e.seatIndex].chips + state.seats[e.seatIndex].streetBet - avgVillainBet)));
  const isAllIn = betTo >= legal.maxBetOrRaiseTo;
  const r2 = board.length === 5 || isAllIn ? 1 : 0.95;
  const pFold = ctx.deciders.length > 0 ? alpha : 0;
  const whenFold = equityAllInOnly * pot;
  const whenCalled = r2 * eqC * (pot + added + villainCall) - added;
  const ev = pFold * whenFold + (1 - pFold) * whenCalled;

  const isBet = legal.canBet;
  const action: ActionType = isAllIn ? 'all-in' : isBet ? 'bet' : 'raise';
  const potFrac = Math.round((added / Math.max(1, pot)) * 100);
  const labelZh = isAllIn
    ? `全下 ${betTo}`
    : isBet
      ? `下注 ${betTo}（${potFrac}% 池）`
      : `加注到 ${betTo}`;
  return {
    action,
    amount: betTo,
    labelZh,
    evBb: Number((ev / bb).toFixed(2)),
    foldEqPct: Number((pFold * 100).toFixed(0)),
    eqWhenCalledPct: Number((eqC * 100).toFixed(1)),
    pFold,
  };
}

/** Candidate bet/raise targets for the current spot (all clamped to legal bounds). */
function candidateTargets(state: GameState, seatIndex: number): number[] {
  const legal = getLegalActions(state, seatIndex);
  if (!legal.canBet && !legal.canRaise) return [];
  const bb = Math.max(1, state.config.bigBlind);
  const seat = state.seats[seatIndex];
  const pot = state.pot;
  const out = new Set<number>();
  const clamp = (x: number) => Math.max(legal.minBetOrRaiseTo, Math.min(legal.maxBetOrRaiseTo, Math.round(x)));

  if (state.street === 'preflop') {
    const limpers = state.actions.filter((a) => a.street === 'preflop' && a.type === 'call').length;
    if (state.streetRaiseCount <= 1) {
      out.add(clamp(bb * (seat.position === 'SB' ? 3 : 2.5) + limpers * bb));
    } else if (state.streetRaiseCount === 2) {
      const ip = isInPosition(state, seatIndex) && seat.position !== 'SB' && seat.position !== 'BB';
      out.add(clamp(state.currentBet * (ip ? 3 : 3.8)));
    } else {
      out.add(clamp(state.currentBet * 2.3));
    }
  } else if (legal.canBet) {
    for (const f of [0.33, 0.66, 1.0]) out.add(clamp(pot * f));
  } else {
    out.add(clamp(state.currentBet * 3));
    out.add(clamp(state.currentBet + (pot + legal.toCall)));
  }

  const effective = Math.min(
    seat.chips + seat.streetBet,
    Math.max(
      0,
      ...state.seats
        .filter((s) => s.seatIndex !== seatIndex && !s.folded && !s.sittingOut)
        .map((s) => s.chips + s.streetBet),
    ),
  );
  const spr = pot > 0 ? effective / pot : 99;
  if (spr <= 2.2 || Array.from(out).some((t) => t >= legal.maxBetOrRaiseTo * 0.6)) {
    out.add(legal.maxBetOrRaiseTo);
  }
  return Array.from(out).sort((x, y) => x - y);
}

/**
 * Implied odds for genuine draws (flush / straight, not overcards): when the draw gets there on
 * the next card, the opponent pays off part of the time. Nut draws get paid more and lose less.
 */
export function impliedOddsChips(state: GameState, seatIndex: number, callAmount: number): number {
  if (state.street !== 'flop' && state.street !== 'turn') return 0;
  const seat = state.seats[seatIndex];
  const outs = detectDrawsAndOuts(seat.holeCards, state.board);
  const drawOuts = outs.draws
    .filter((d) => d.labelEn === 'Flush Draw' || d.labelEn.includes('Straight'))
    .reduce((acc, d) => acc + d.outs, 0);
  if (drawOuts < 4) return 0;
  const villainStacks = state.seats
    .filter((s) => s.seatIndex !== seatIndex && !s.folded && !s.sittingOut)
    .map((s) => s.chips);
  const effectiveAfterCall = Math.min(seat.chips - callAmount, Math.max(0, ...villainStacks));
  if (effectiveAfterCall <= 0) return 0;
  // Nut flush draw (holding the ace of the draw suit) gets paid off more often
  const suitCounts = new Map<string, number>();
  for (const c of [...seat.holeCards, ...state.board]) suitCounts.set(c.suit, (suitCounts.get(c.suit) ?? 0) + 1);
  const drawSuit = Array.from(suitCounts.entries()).find(([, n]) => n === 4)?.[0];
  const nut = Boolean(drawSuit && seat.holeCards.some((c) => c.suit === drawSuit && c.rank === 14));
  const unseen = state.street === 'flop' ? 47 : 46;
  const hitNext = Math.min(0.45, Math.min(drawOuts, 15) / unseen);
  const extraWin = Math.min(effectiveAfterCall, (state.pot + callAmount) * 0.6) * (nut ? 0.45 : 0.3);
  return hitNext * extraWin;
}

export interface AnalyzeOptions {
  iterations?: number;
  /** Additional bet/raise targets to price (e.g. the size the human actually chose). */
  extraTargets?: number[];
}

export function analyzeDecision(state: GameState, seatIndex: number, opts: AnalyzeOptions = {}): DecisionAnalysis | null {
  const seat = state.seats[seatIndex];
  if (!seat || seat.holeCards.length < 2) return null;
  const legal = getLegalActions(state, seatIndex);
  const bb = Math.max(1, state.config.bigBlind);
  const dead = [...seat.holeCards, ...state.board];
  const iterations = opts.iterations ?? 900;

  const oppIdx =
    state.street === 'preflop'
      ? preflopOpponents(state, seatIndex)
      : state.seats
          .filter((s) => s.seatIndex !== seatIndex && !s.sittingOut && !s.folded)
          .map((s) => s.seatIndex);
  if (oppIdx.length === 0) return null;

  const estimates = oppIdx.map((i) => inferSeatRange(state, i, dead));
  const deciders = estimates.filter((e) => !state.seats[e.seatIndex].allIn);
  const allInOpps = estimates.filter((e) => state.seats[e.seatIndex].allIn);

  const equity = equityVsRanges(seat.holeCards, state.board, estimates.map((e) => e.range), iterations);
  const eq = equity.equityPct / 100;
  const inPos = isInPosition(state, seatIndex);
  const realization = state.street === 'river' ? 1 : inPos ? 1 : 0.88;

  const ctx: Ctx = {
    state,
    seatIndex,
    hero: seat.holeCards,
    board: state.board,
    pot: state.pot,
    bb,
    heroStreetBet: seat.streetBet,
    estimates,
    deciders,
    allInOpps,
    realization,
    iterations,
  };

  const options: ActionOption[] = [];
  if (legal.canFold) options.push({ action: 'fold', labelZh: '棄牌', evBb: 0 });
  if (legal.canCheck) {
    options.push({ action: 'check', labelZh: '過牌', evBb: Number(((realization * eq * state.pot) / bb).toFixed(2)) });
  }
  if (legal.canCall) {
    const call = legal.callAmount;
    const r = seat.chips <= call ? 1 : realization;
    const implied = impliedOddsChips(state, seatIndex, call);
    options.push({
      action: 'call',
      amount: call,
      labelZh: implied > 0 ? `跟注 ${call}（含隱含賠率）` : `跟注 ${call}`,
      evBb: Number(((r * eq * (state.pot + call) - call + implied) / bb).toFixed(2)),
    });
  }

  const eqAllInOnly = allInOpps.length
    ? equityVsRanges(seat.holeCards, state.board, allInOpps.map((e) => e.range), Math.round(iterations * 0.4)).equityPct / 100
    : 1;
  const targets = new Set(candidateTargets(state, seatIndex));
  for (const t of opts.extraTargets ?? []) {
    if (legal.canBet || legal.canRaise) {
      targets.add(Math.max(legal.minBetOrRaiseTo, Math.min(legal.maxBetOrRaiseTo, Math.round(t))));
    }
  }
  for (const t of Array.from(targets).sort((x, y) => x - y)) {
    const { pFold: _pf, ...opt } = aggressiveEV(ctx, t, eqAllInOnly);
    void _pf;
    options.push(opt);
  }

  let best = options[0];
  for (const o of options) if (o.evBb > best.evBb) best = o;
  const potBb = state.pot / bb;
  const tol = Math.max(0.15, potBb * 0.03);
  const mixed = new Set<ActionType>();
  for (const o of options) if (best.evBb - o.evBb <= tol) mixed.add(o.action === 'all-in' ? (legal.canBet ? 'bet' : 'raise') : o.action);

  // Primary villain = last aggressor still in the hand, else the first opponent
  const lastAggro = [...state.actions]
    .reverse()
    .find((a) => (a.type === 'bet' || a.type === 'raise' || a.type === 'all-in') && oppIdx.includes(a.seatIndex));
  const primary = estimates.find((e) => e.seatIndex === lastAggro?.seatIndex) ?? estimates[0];

  const summarize = (e: RangeEstimate): VillainSummary => ({
    seatIndex: e.seatIndex,
    name: e.playerName,
    position: e.position,
    lineZh: e.lineZh,
    widthPct: e.widthPct,
  });

  return {
    equity,
    villains: estimates.map(summarize),
    primaryVillain: primary ? { ...summarize(primary), matrix: rangeToMatrix(primary.range) } : null,
    options,
    best,
    mixedActions: Array.from(mixed),
    inPosition: inPos,
    realization,
  };
}

