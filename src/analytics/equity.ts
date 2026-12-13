import { createDeck } from '../engine/deck.ts';
import { evaluateHandScoreFast } from '../engine/evaluator.ts';
import type { Card, Rank, Suit } from '../engine/types.ts';

export interface EquityResult {
  winPct: number;
  tiePct: number;
  equityPct: number;
  iterations: number;
  opponents: number;
}

/**
 * Fast, unbiased Monte Carlo Equity Simulator for Texas Hold'em.
 * Uses partial Fisher-Yates sampling over remaining deck cards so 1,500 trials take ~8–15ms.
 */
export function estimateEquityMonteCarlo(
  heroCards: readonly Card[],
  board: readonly Card[],
  activeOpponents: number,
  iterations = 1200,
): EquityResult {
  const oppCount = Math.max(1, Math.min(8, activeOpponents));
  if (heroCards.length < 2) {
    return { winPct: 0, tiePct: 0, equityPct: 0, iterations: 0, opponents: oppCount };
  }

  const dead = new Set<string>();
  for (const c of heroCards) dead.add(c.code);
  for (const c of board) dead.add(c.code);

  const deck = createDeck().filter((c) => !dead.has(c.code));
  const boardNeeded = 5 - board.length;
  const totalDraw = boardNeeded + oppCount * 2;
  const deckLen = deck.length;

  let wins = 0;
  let ties = 0;
  let equitySum = 0;

  // Reusable card buffers to eliminate GC churn inside hot loop
  const heroSeven: Card[] = new Array(7);
  const oppSeven: Card[] = new Array(7);
  heroSeven[0] = heroCards[0];
  heroSeven[1] = heroCards[1];
  for (let b = 0; b < board.length; b++) {
    heroSeven[2 + b] = board[b];
    oppSeven[2 + b] = board[b];
  }

  for (let iter = 0; iter < iterations; iter++) {
    // Partial Fisher-Yates for only the `totalDraw` cards needed
    for (let i = 0; i < totalDraw; i++) {
      const j = i + Math.floor(Math.random() * (deckLen - i));
      const tmp = deck[i];
      deck[i] = deck[j];
      deck[j] = tmp;
    }

    // Fill remaining board cards
    for (let b = 0; b < boardNeeded; b++) {
      const c = deck[b];
      heroSeven[2 + board.length + b] = c;
      oppSeven[2 + board.length + b] = c;
    }

    const heroScore = evaluateHandScoreFast(heroSeven);
    let lost = false;
    let tiedCount = 0;

    let offset = boardNeeded;
    for (let o = 0; o < oppCount; o++) {
      oppSeven[0] = deck[offset++];
      oppSeven[1] = deck[offset++];
      const oppScore = evaluateHandScoreFast(oppSeven);
      if (oppScore > heroScore) {
        lost = true;
        break;
      }
      if (oppScore === heroScore) {
        tiedCount++;
      }
    }

    if (!lost) {
      if (tiedCount === 0) {
        wins++;
        equitySum += 1;
      } else {
        ties++;
        equitySum += 1 / (tiedCount + 1);
      }
    }
  }

  return {
    winPct: Number(((wins / iterations) * 100).toFixed(1)),
    tiePct: Number(((ties / iterations) * 100).toFixed(1)),
    equityPct: Number(((equitySum / iterations) * 100).toFixed(1)),
    iterations,
    opponents: oppCount,
  };
}

export interface DrawInfo {
  labelZh: string;
  labelEn: string;
  outs: number;
}

export interface OutsAnalysis {
  draws: DrawInfo[];
  estimatedOuts: number;
  ruleOf2And4Pct: number;
  cardsToCome: number;
}

/**
 * Postflop Outs & Draw Detector (Flop / Turn).
 * Identifies Flush Draws, Open-Ended Straight Draws, Gutshots, Overcards, and Backdoor draws.
 */
export function detectDrawsAndOuts(heroCards: readonly Card[], board: readonly Card[]): OutsAnalysis {
  if (heroCards.length < 2 || board.length < 3 || board.length >= 5) {
    return { draws: [], estimatedOuts: 0, ruleOf2And4Pct: 0, cardsToCome: 0 };
  }

  const all = [...heroCards, ...board];
  const cardsToCome = 5 - board.length;
  const draws: DrawInfo[] = [];

  // 1. Flush Draw (4 of same suit, at least 1 in hero hand)
  const suitCounts: Record<Suit, number> = { s: 0, h: 0, d: 0, c: 0 };
  const heroSuits: Record<Suit, number> = { s: 0, h: 0, d: 0, c: 0 };
  for (const c of all) suitCounts[c.suit]++;
  for (const c of heroCards) heroSuits[c.suit]++;

  let hasFlush = false;
  let flushDrawOuts = 0;
  for (const s of ['s', 'h', 'd', 'c'] as const) {
    if (suitCounts[s] >= 5) hasFlush = true;
    else if (suitCounts[s] === 4 && heroSuits[s] >= 1) {
      flushDrawOuts = 9;
      draws.push({
        labelZh: heroSuits[s] === 2 ? '同花聽牌 (Flush Draw, 雙張)' : '單張同花聽牌 (4-Flush Draw)',
        labelEn: 'Flush Draw',
        outs: 9,
      });
    } else if (board.length === 3 && suitCounts[s] === 3 && heroSuits[s] === 2) {
      draws.push({
        labelZh: '後門同花聽牌 (Backdoor Flush)',
        labelEn: 'Backdoor Flush Draw',
        outs: 1,
      });
    }
  }

  // 2. Exact Straight Outs (test which unseen ranks complete a 5-card straight)
  const presentRanks = new Set<number>(all.map((c) => c.rank));
  const hasStraightNow = (() => {
    let mask = 0;
    for (const r of presentRanks) mask |= 1 << r;
    for (let h = 14; h >= 6; h--) {
      if ((mask & (0b11111 << (h - 4))) === (0b11111 << (h - 4))) return true;
    }
    const wheel = (1 << 14) | (1 << 5) | (1 << 4) | (1 << 3) | (1 << 2);
    return (mask & wheel) === wheel;
  })();

  let straightRankOuts = 0;
  if (!hasStraightNow) {
    for (let r = 2; r <= 14; r++) {
      if (presentRanks.has(r)) continue;
      let mask = 1 << r;
      for (const pr of presentRanks) mask |= 1 << pr;
      let makesStraight = false;
      for (let h = 14; h >= 6; h--) {
        if ((mask & (0b11111 << (h - 4))) === (0b11111 << (h - 4))) {
          makesStraight = true;
          break;
        }
      }
      const wheel = (1 << 14) | (1 << 5) | (1 << 4) | (1 << 3) | (1 << 2);
      if ((mask & wheel) === wheel) makesStraight = true;
      if (makesStraight) straightRankOuts++;
    }
  }

  let straightCardOuts = 0;
  if (straightRankOuts >= 2) {
    straightCardOuts = 8;
    draws.push({
      labelZh: '兩頭順聽牌 (OESD / Double Gutter)',
      labelEn: 'Open-Ended Straight Draw',
      outs: 8,
    });
  } else if (straightRankOuts === 1) {
    straightCardOuts = 4;
    draws.push({
      labelZh: '卡順聽牌 (Gutshot)',
      labelEn: 'Gutshot Straight Draw',
      outs: 4,
    });
  }

  // 3. Overcards (only when hero has not paired board)
  const boardMax = Math.max(...board.map((c) => c.rank)) as Rank;
  const boardRankSet = new Set(board.map((c) => c.rank));
  const heroPaired =
    heroCards[0].rank === heroCards[1].rank ||
    boardRankSet.has(heroCards[0].rank) ||
    boardRankSet.has(heroCards[1].rank);

  let overcardOuts = 0;
  if (!heroPaired && !hasFlush && !hasStraightNow) {
    const overs = heroCards.filter((c) => c.rank > boardMax);
    if (overs.length === 2) {
      overcardOuts = 6;
      draws.push({
        labelZh: '雙高牌 (2 Overcards)',
        labelEn: 'Two Overcards',
        outs: 6,
      });
    } else if (overs.length === 1) {
      overcardOuts = 3;
      draws.push({
        labelZh: '單高牌 (1 Overcard)',
        labelEn: 'One Overcard',
        outs: 3,
      });
    }
  }

  // Discount overlap between flush draw & straight draw (~2 shared cards)
  let totalOuts = flushDrawOuts + straightCardOuts + overcardOuts;
  if (flushDrawOuts > 0 && straightCardOuts > 0) {
    totalOuts -= straightCardOuts === 8 ? 2 : 1;
  }

  const ruleMultiplier = cardsToCome === 2 ? 4 : 2;
  const ruleOf2And4Pct = Math.min(95, totalOuts * ruleMultiplier);

  return {
    draws,
    estimatedOuts: totalOuts,
    ruleOf2And4Pct,
    cardsToCome,
  };
}
