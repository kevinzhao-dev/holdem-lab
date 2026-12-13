import type { Card, HandEvalResult, Rank, Suit } from './types.ts';
import { rankToNameZh } from './deck.ts';

const CATEGORY_META: ReadonlyArray<{ en: string; zh: string }> = [
  { en: 'High Card', zh: '高牌 (High Card)' },
  { en: 'One Pair', zh: '一對 (One Pair)' },
  { en: 'Two Pair', zh: '兩對 (Two Pair)' },
  { en: 'Three of a Kind', zh: '三條 (Trips / Set)' },
  { en: 'Straight', zh: '順子 (Straight)' },
  { en: 'Flush', zh: '同花 (Flush)' },
  { en: 'Full House', zh: '葫蘆 (Full House)' },
  { en: 'Four of a Kind', zh: '鐵支 / 四條 (Quads)' },
  { en: 'Straight Flush', zh: '同花順 (Straight Flush)' },
];

// Base-15 packing: category * 15^5 + r0 * 15^4 + r1 * 15^3 + r2 * 15^2 + r3 * 15 + r4
const P1 = 15;
const P2 = 225;
const P3 = 3375;
const P4 = 50625;
const P5 = 759375;

function packScore(cat: number, r0 = 0, r1 = 0, r2 = 0, r3 = 0, r4 = 0): number {
  return cat * P5 + r0 * P4 + r1 * P3 + r2 * P2 + r3 * P1 + r4;
}

/**
 * Fast bitmask straight finder. Bit i represents rank i (2..14).
 * Returns highest rank of straight (5 for A-2-3-4-5 wheel, up to 14 for A-high), or 0 if none.
 */
function findStraightHighFromMask(mask: number): number {
  // Check from A-high (14) down to 6-high
  for (let high = 14; high >= 6; high--) {
    const straightMask = 0b11111 << (high - 4);
    if ((mask & straightMask) === straightMask) return high;
  }
  // Wheel straight: A-2-3-4-5 (bits 14, 2, 3, 4, 5)
  const wheelMask = (1 << 14) | (1 << 5) | (1 << 4) | (1 << 3) | (1 << 2);
  if ((mask & wheelMask) === wheelMask) return 5;
  return 0;
}

/**
 * Ultra-fast numeric score for 5 to 7 cards (used inside Monte Carlo hot loops).
 * Guaranteed identical ordering to evaluateHand().score.
 */
export function evaluateHandScoreFast(cards: readonly Card[]): number {
  const n = cards.length;
  const rankCounts = new Uint8Array(15);
  const suitCounts = new Uint8Array(4);
  const suitMasks = new Uint16Array(4);
  let allRankMask = 0;

  for (let i = 0; i < n; i++) {
    const c = cards[i];
    const r = c.rank;
    const sIdx = c.suit === 's' ? 0 : c.suit === 'h' ? 1 : c.suit === 'd' ? 2 : 3;
    rankCounts[r]++;
    suitCounts[sIdx]++;
    suitMasks[sIdx] |= 1 << r;
    allRankMask |= 1 << r;
  }

  // 1. Check Flush & Straight Flush
  let flushSuitIdx = -1;
  for (let s = 0; s < 4; s++) {
    if (suitCounts[s] >= 5) {
      flushSuitIdx = s;
      break;
    }
  }

  if (flushSuitIdx !== -1) {
    const sfHigh = findStraightHighFromMask(suitMasks[flushSuitIdx]);
    if (sfHigh > 0) {
      return packScore(8, sfHigh);
    }
  }

  // Gather rank multiplicities from highest to lowest
  let quad = 0;
  let trip1 = 0;
  let trip2 = 0;
  let pair1 = 0;
  let pair2 = 0;
  const singles: number[] = [];

  for (let r = 14; r >= 2; r--) {
    const cnt = rankCounts[r];
    if (cnt === 4) {
      quad = r;
    } else if (cnt === 3) {
      if (!trip1) trip1 = r;
      else if (!trip2) trip2 = r;
    } else if (cnt === 2) {
      if (!pair1) pair1 = r;
      else if (!pair2) pair2 = r;
    } else if (cnt === 1) {
      singles.push(r);
    }
  }

  // 2. Four of a Kind
  if (quad) {
    let kicker = 0;
    for (let r = 14; r >= 2; r--) {
      if (r !== quad && rankCounts[r] > 0) {
        kicker = r;
        break;
      }
    }
    return packScore(7, quad, kicker);
  }

  // 3. Full House
  if (trip1 && (trip2 || pair1)) {
    const pairPart = Math.max(trip2, pair1);
    return packScore(6, trip1, pairPart);
  }

  // 4. Flush
  if (flushSuitIdx !== -1) {
    const fMask = suitMasks[flushSuitIdx];
    const top5: number[] = [];
    for (let r = 14; r >= 2 && top5.length < 5; r--) {
      if (fMask & (1 << r)) top5.push(r);
    }
    return packScore(5, top5[0], top5[1], top5[2], top5[3], top5[4]);
  }

  // 5. Straight
  const straightHigh = findStraightHighFromMask(allRankMask);
  if (straightHigh > 0) {
    return packScore(4, straightHigh);
  }

  // 6. Three of a Kind
  if (trip1) {
    return packScore(3, trip1, singles[0] ?? 0, singles[1] ?? 0);
  }

  // 7. Two Pair
  if (pair1 && pair2) {
    // Kicker could be a 3rd pair or a single!
    let kicker = 0;
    for (let r = 14; r >= 2; r--) {
      if (r !== pair1 && r !== pair2 && rankCounts[r] > 0) {
        kicker = r;
        break;
      }
    }
    return packScore(2, pair1, pair2, kicker);
  }

  // 8. One Pair
  if (pair1) {
    return packScore(1, pair1, singles[0] ?? 0, singles[1] ?? 0, singles[2] ?? 0);
  }

  // 9. High Card
  return packScore(
    0,
    singles[0] ?? 0,
    singles[1] ?? 0,
    singles[2] ?? 0,
    singles[3] ?? 0,
    singles[4] ?? 0,
  );
}

/**
 * Full 5-to-7 card evaluator with exact best-5-card selection and bilingual description.
 */
export function evaluateHand(cards: readonly Card[]): HandEvalResult {
  if (cards.length < 5) {
    throw new Error(`evaluateHand requires at least 5 cards, received ${cards.length}`);
  }

  const bySuit: Record<Suit, Card[]> = { s: [], h: [], d: [], c: [] };
  const byRank = new Map<Rank, Card[]>();
  let allRankMask = 0;

  for (const c of cards) {
    bySuit[c.suit].push(c);
    const list = byRank.get(c.rank) ?? [];
    list.push(c);
    byRank.set(c.rank, list);
    allRankMask |= 1 << c.rank;
  }

  for (const suit of ['s', 'h', 'd', 'c'] as const) {
    bySuit[suit].sort((a, b) => b.rank - a.rank);
  }

  const pickStraightCards = (pool: readonly Card[], high: number): Card[] => {
    const neededRanks: Rank[] =
      high === 5
        ? [5, 4, 3, 2, 14]
        : ([high, high - 1, high - 2, high - 3, high - 4] as Rank[]);
    return neededRanks.map((r) => {
      const found = pool.find((c) => c.rank === r);
      if (!found) throw new Error(`Internal evaluator error: missing rank ${r}`);
      return found;
    });
  };

  // 1. Check Flush & Straight Flush
  let flushCards: Card[] | null = null;
  for (const suit of ['s', 'h', 'd', 'c'] as const) {
    if (bySuit[suit].length >= 5) {
      flushCards = bySuit[suit];
      let fMask = 0;
      for (const c of flushCards) fMask |= 1 << c.rank;
      const sfHigh = findStraightHighFromMask(fMask);
      if (sfHigh > 0) {
        const bestFive = pickStraightCards(flushCards, sfHigh);
        const isRoyal = sfHigh === 14;
        return {
          category: 8,
          categoryNameEn: isRoyal ? 'Royal Flush' : CATEGORY_META[8].en,
          categoryNameZh: isRoyal ? '皇家同花順 (Royal Flush)' : CATEGORY_META[8].zh,
          score: packScore(8, sfHigh),
          bestFive,
          descriptionEn: isRoyal
            ? 'Royal Flush'
            : `Straight Flush, ${rankToNameZh(sfHigh as Rank)}-high`,
          descriptionZh: isRoyal
            ? '皇家同花順'
            : `${rankToNameZh(sfHigh as Rank)} 高同花順`,
        };
      }
      break;
    }
  }

  const quads: Rank[] = [];
  const trips: Rank[] = [];
  const pairs: Rank[] = [];
  const singles: Rank[] = [];

  for (let r = 14 as Rank; r >= 2; r = (r - 1) as Rank) {
    const cnt = byRank.get(r)?.length ?? 0;
    if (cnt === 4) quads.push(r);
    else if (cnt === 3) trips.push(r);
    else if (cnt === 2) pairs.push(r);
    else if (cnt === 1) singles.push(r);
  }

  // 2. Four of a Kind
  if (quads.length > 0) {
    const q = quads[0];
    const kickerCard = [...cards]
      .filter((c) => c.rank !== q)
      .sort((a, b) => b.rank - a.rank)[0];
    const bestFive = [...(byRank.get(q) ?? []), kickerCard];
    return {
      category: 7,
      categoryNameEn: CATEGORY_META[7].en,
      categoryNameZh: CATEGORY_META[7].zh,
      score: packScore(7, q, kickerCard.rank),
      bestFive,
      descriptionEn: `Four of a Kind, ${rankToNameZh(q)}s`,
      descriptionZh: `${rankToNameZh(q)} 鐵支（踢腳 ${rankToNameZh(kickerCard.rank)}）`,
    };
  }

  // 3. Full House
  if (trips.length > 0 && (trips.length >= 2 || pairs.length > 0)) {
    const t = trips[0];
    const p = trips.length >= 2 ? Math.max(trips[1], pairs[0] ?? 0) as Rank : pairs[0];
    const bestFive = [...(byRank.get(t) ?? []), ...(byRank.get(p) ?? []).slice(0, 2)];
    return {
      category: 6,
      categoryNameEn: CATEGORY_META[6].en,
      categoryNameZh: CATEGORY_META[6].zh,
      score: packScore(6, t, p),
      bestFive,
      descriptionEn: `Full House, ${rankToNameZh(t)}s full of ${rankToNameZh(p)}s`,
      descriptionZh: `${rankToNameZh(t)} 帶 ${rankToNameZh(p)} 葫蘆`,
    };
  }

  // 4. Flush
  if (flushCards) {
    const bestFive = flushCards.slice(0, 5);
    return {
      category: 5,
      categoryNameEn: CATEGORY_META[5].en,
      categoryNameZh: CATEGORY_META[5].zh,
      score: packScore(
        5,
        bestFive[0].rank,
        bestFive[1].rank,
        bestFive[2].rank,
        bestFive[3].rank,
        bestFive[4].rank,
      ),
      bestFive,
      descriptionEn: `Flush, ${rankToNameZh(bestFive[0].rank)}-high`,
      descriptionZh: `${rankToNameZh(bestFive[0].rank)} 高同花`,
    };
  }

  // 5. Straight
  const straightHigh = findStraightHighFromMask(allRankMask);
  if (straightHigh > 0) {
    const bestFive = pickStraightCards(cards, straightHigh);
    return {
      category: 4,
      categoryNameEn: CATEGORY_META[4].en,
      categoryNameZh: CATEGORY_META[4].zh,
      score: packScore(4, straightHigh),
      bestFive,
      descriptionEn: `Straight, ${rankToNameZh(straightHigh as Rank)}-high`,
      descriptionZh: `${rankToNameZh(straightHigh as Rank)} 高順子`,
    };
  }

  // 6. Three of a Kind
  if (trips.length > 0) {
    const t = trips[0];
    const kickers = [...cards]
      .filter((c) => c.rank !== t)
      .sort((a, b) => b.rank - a.rank)
      .slice(0, 2);
    const bestFive = [...(byRank.get(t) ?? []), ...kickers];
    return {
      category: 3,
      categoryNameEn: CATEGORY_META[3].en,
      categoryNameZh: CATEGORY_META[3].zh,
      score: packScore(3, t, kickers[0].rank, kickers[1].rank),
      bestFive,
      descriptionEn: `Three of a Kind, ${rankToNameZh(t)}s`,
      descriptionZh: `${rankToNameZh(t)} 三條`,
    };
  }

  // 7. Two Pair
  if (pairs.length >= 2) {
    const p1 = pairs[0];
    const p2 = pairs[1];
    const kicker = [...cards]
      .filter((c) => c.rank !== p1 && c.rank !== p2)
      .sort((a, b) => b.rank - a.rank)[0];
    const bestFive = [...(byRank.get(p1) ?? []), ...(byRank.get(p2) ?? []), kicker];
    return {
      category: 2,
      categoryNameEn: CATEGORY_META[2].en,
      categoryNameZh: CATEGORY_META[2].zh,
      score: packScore(2, p1, p2, kicker.rank),
      bestFive,
      descriptionEn: `Two Pair, ${rankToNameZh(p1)}s and ${rankToNameZh(p2)}s`,
      descriptionZh: `${rankToNameZh(p1)} 與 ${rankToNameZh(p2)} 兩對`,
    };
  }

  // 8. One Pair
  if (pairs.length === 1) {
    const p = pairs[0];
    const kickers = [...cards]
      .filter((c) => c.rank !== p)
      .sort((a, b) => b.rank - a.rank)
      .slice(0, 3);
    const bestFive = [...(byRank.get(p) ?? []), ...kickers];
    return {
      category: 1,
      categoryNameEn: CATEGORY_META[1].en,
      categoryNameZh: CATEGORY_META[1].zh,
      score: packScore(1, p, kickers[0].rank, kickers[1].rank, kickers[2].rank),
      bestFive,
      descriptionEn: `Pair of ${rankToNameZh(p)}s`,
      descriptionZh: `一對 ${rankToNameZh(p)}`,
    };
  }

  // 9. High Card
  const bestFive = [...cards].sort((a, b) => b.rank - a.rank).slice(0, 5);
  return {
    category: 0,
    categoryNameEn: CATEGORY_META[0].en,
    categoryNameZh: CATEGORY_META[0].zh,
    score: packScore(
      0,
      bestFive[0].rank,
      bestFive[1].rank,
      bestFive[2].rank,
      bestFive[3].rank,
      bestFive[4].rank,
    ),
    bestFive,
    descriptionEn: `${rankToNameZh(bestFive[0].rank)}-high`,
    descriptionZh: `${rankToNameZh(bestFive[0].rank)} 高牌`,
  };
}
