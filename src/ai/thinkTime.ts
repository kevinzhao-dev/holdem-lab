import { analyzeDecision } from '../analytics/decisionEngine.ts';
import { getPreflopHandStrength } from '../analytics/ranges.ts';
import { getLegalActions } from '../engine/game.ts';
import type { ActionType, GameState } from '../engine/types.ts';

/**
 * Human-like reaction time for AI seats.
 *
 * Every AI decision is shown no sooner than a target delay inside the user's [minMs, maxMs]
 * range. Easy spots (folding trash, checking back air, an obvious value bet) land near the
 * minimum; close, expensive decisions (a big river bet, a call for most of the stack, EVs that
 * are nearly tied) land near the maximum. The decision itself is already made: the client just
 * waits until the target time before revealing it. An external harness slower than the target
 * is never cut short.
 */

export interface ReactionRange {
  minMs: number;
  maxMs: number;
}

export const DEFAULT_REACTION: ReactionRange = { minMs: 800, maxMs: 4000 };
export const MAX_REACTION_MS = 60_000;

export function normalizeReaction(minMs: unknown, maxMs: unknown): ReactionRange {
  const toMs = (v: unknown, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(Math.max(0, Math.min(MAX_REACTION_MS, n))) : fallback;
  };
  const min = toMs(minMs, DEFAULT_REACTION.minMs);
  const max = toMs(maxMs, DEFAULT_REACTION.maxMs);
  return min <= max ? { minMs: min, maxMs: max } : { minMs: max, maxMs: min };
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/**
 * 0 = trivial, 1 = agonizing. Must be called BEFORE the action is applied.
 * Uses the acting seat's own cards (it is that player's own thinking time).
 */
export function decisionDifficulty(state: GameState, seatIndex: number, action: ActionType, amount?: number): number {
  const seat = state.seats[seatIndex];
  const legal = getLegalActions(state, seatIndex);
  const bb = Math.max(1, state.config.bigBlind);
  const stackTotal = Math.max(1, seat.chips + seat.streetBet);
  const putIn =
    action === 'call' ? legal.toCall : action === 'fold' || action === 'check' ? 0 : Math.max(0, (amount ?? legal.maxBetOrRaiseTo) - seat.streetBet);
  // Share of the stack this decision is about (what is risked by calling or by betting)
  const risk = clamp01(Math.max(legal.toCall, putIn) / stackTotal);
  const bigCommit = risk >= 0.5 || action === 'all-in' ? 0.2 : 0;

  if (state.street === 'preflop') {
    const unopened = state.streetRaiseCount <= 1;
    if (unopened) {
      if (legal.toCall === 0) return clamp01(0.08 + bigCommit);
      return clamp01((action === 'fold' ? 0.05 : 0.15) + bigCommit);
    }
    const strength = getPreflopHandStrength(seat.holeCards[0], seat.holeCards[1]).score;
    // Hands near the middle are the borderline ones; premiums and trash are quick
    const marginal = 1 - Math.min(1, Math.abs(strength - 55) / 40);
    const base = state.streetRaiseCount >= 3 ? 0.5 : 0.3;
    return clamp01(base + 0.25 * marginal + 0.4 * risk + bigCommit);
  }

  // Postflop: how close are the best options, and how much is at stake?
  let closeness = 0.5;
  const analysis = analyzeDecision(state, seatIndex, { iterations: 220 });
  if (analysis && analysis.options.length >= 2) {
    const evs = analysis.options.map((o) => o.evBb).sort((a, b) => b - a);
    const potBb = state.pot / bb;
    const gap = evs[0] - evs[1];
    closeness = 1 - clamp01(gap / Math.max(0.6, potBb * 0.2));
  }
  const base = legal.toCall > 0 ? 0.22 : 0.08;
  const streetWeight = state.street === 'river' ? 0.15 : state.street === 'turn' ? 0.08 : 0;
  return clamp01(base + streetWeight + 0.35 * closeness + 0.35 * clamp01(risk * 2) + bigCommit);
}

/** Maps difficulty to a delay inside the range, skewed toward quick answers, with some jitter. */
export function reactionDelayMs(difficulty: number, range: ReactionRange, rand: () => number = Math.random): number {
  const t = clamp01(difficulty + (rand() - 0.5) * 0.2);
  return Math.round(range.minMs + (range.maxMs - range.minMs) * t ** 1.4);
}
