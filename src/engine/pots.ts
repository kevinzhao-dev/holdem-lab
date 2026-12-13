import type { Card, HandEvalResult, PlayerSeat, PotSlice, WinnerAward } from './types.ts';
import { evaluateHand } from './evaluator.ts';

/**
 * Computes exact Main Pot + Side Pots from all players' totalCommitted amounts.
 * Folded players' chips stay in the pot, but folded players are NOT eligible to win.
 * Uncontested overbets (only 1 eligible player in top slice) are still returned to that player cleanly.
 */
export function calculatePotSlices(seats: readonly PlayerSeat[]): PotSlice[] {
  const contributors = seats.filter((s) => s.totalCommitted > 0);
  if (contributors.length === 0) return [];

  const uniqueLevels = Array.from(
    new Set(contributors.map((s) => s.totalCommitted)),
  ).sort((a, b) => a - b);

  const rawSlices: PotSlice[] = [];
  let prevLevel = 0;

  for (const level of uniqueLevels) {
    const delta = level - prevLevel;
    if (delta <= 0) continue;

    let sliceAmount = 0;
    const eligibleSeats: number[] = [];

    for (const s of contributors) {
      if (s.totalCommitted >= level) {
        sliceAmount += delta;
        if (!s.folded) {
          eligibleSeats.push(s.seatIndex);
        }
      }
    }

    if (sliceAmount > 0) {
      // Merge consecutive slices with identical eligible seat sets
      const prev = rawSlices[rawSlices.length - 1];
      if (
        prev &&
        prev.eligibleSeats.length === eligibleSeats.length &&
        prev.eligibleSeats.every((idx, i) => idx === eligibleSeats[i])
      ) {
        prev.amount += sliceAmount;
      } else {
        rawSlices.push({ amount: sliceAmount, eligibleSeats });
      }
    }

    prevLevel = level;
  }

  return rawSlices;
}

/**
 * Distributes all pot slices at showdown (or uncontested fold win).
 * Applies standard odd-chip rule: odd chips go to winners clockwise from dealer button.
 */
export function resolvePots(
  seats: readonly PlayerSeat[],
  board: readonly Card[],
  dealerSeatIndex: number,
): { pots: PotSlice[]; awards: WinnerAward[]; handEvals: Map<number, HandEvalResult> } {
  const pots = calculatePotSlices(seats);
  const awards: WinnerAward[] = [];
  const handEvals = new Map<number, HandEvalResult>();

  const activeUnfolded = seats.filter((s) => !s.folded && !s.sittingOut && s.holeCards.length === 2);

  // If everyone else folded, the single remaining player wins all pots without showdown
  if (activeUnfolded.length === 1) {
    const soleWinner = activeUnfolded[0];
    const totalPot = pots.reduce((acc, p) => acc + p.amount, 0);
    if (totalPot > 0) {
      awards.push({
        seatIndex: soleWinner.seatIndex,
        playerName: soleWinner.name,
        amount: totalPot,
        potIndex: 0,
        wonByFold: true,
      });
    }
    return { pots, awards, handEvals };
  }

  // Evaluate all remaining hands
  for (const seat of activeUnfolded) {
    handEvals.set(seat.seatIndex, evaluateHand([...seat.holeCards, ...board]));
  }

  const totalSeats = seats.length;
  const clockwiseDistanceFromDealer = (seatIdx: number): number =>
    (seatIdx - dealerSeatIndex - 1 + totalSeats * 2) % totalSeats;

  pots.forEach((slice, potIndex) => {
    let contenders = slice.eligibleSeats.filter((idx) => handEvals.has(idx));
    // Orphaned slice (every contributor at this level folded): chips must not vanish —
    // award it to the best remaining hand(s) among all live players.
    if (contenders.length === 0) contenders = Array.from(handEvals.keys());
    if (contenders.length === 0) return;

    if (contenders.length === 1) {
      const seat = seats[contenders[0]];
      awards.push({
        seatIndex: seat.seatIndex,
        playerName: seat.name,
        amount: slice.amount,
        potIndex,
        handEval: handEvals.get(seat.seatIndex),
        wonByFold: false,
      });
      return;
    }

    let bestScore = -1;
    for (const idx of contenders) {
      const sc = handEvals.get(idx)!.score;
      if (sc > bestScore) bestScore = sc;
    }

    const winners = contenders
      .filter((idx) => handEvals.get(idx)!.score === bestScore)
      .sort((a, b) => clockwiseDistanceFromDealer(a) - clockwiseDistanceFromDealer(b));

    const baseShare = Math.floor(slice.amount / winners.length);
    let remainder = slice.amount - baseShare * winners.length;

    for (const idx of winners) {
      const extra = remainder > 0 ? 1 : 0;
      if (remainder > 0) remainder--;
      const seat = seats[idx];
      awards.push({
        seatIndex: seat.seatIndex,
        playerName: seat.name,
        amount: baseShare + extra,
        potIndex,
        handEval: handEvals.get(idx),
        wonByFold: false,
      });
    }
  });

  return { pots, awards, handEvals };
}
