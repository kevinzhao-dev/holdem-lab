import type { Card, Position } from '../engine/types.ts';
import { toStartingHandNotation } from '../engine/deck.ts';

export const MATRIX_RANKS = ['A', 'K', 'Q', 'J', 'T', '9', '8', '7', '6', '5', '4', '3', '2'] as const;

export type PreflopActionBucket = 'raise' | 'threebet' | 'call' | 'mixed' | 'fold';

/**
 * Scientifically calibrated 6-Max 100BB GTO Preflop Opening (RFI) Ranges.
 * Approximate frequencies:
 * - UTG: ~16% (tight, strong high-card equity & suited broadways/pairs)
 * - HJ:  ~21%
 * - CO:  ~28%
 * - BTN: ~44% (stealing position, wide suited connectors/gappers/offsuit broadways)
 * - SB:  ~42% (raise or fold strategy in modern 6-Max GTO)
 * - BB:  Defend range vs standard open (~48% defend/3-bet)
 */
export const RFI_RANGES: Record<Position, Set<string>> = {
  UTG: new Set([
    'AA', 'KK', 'QQ', 'JJ', 'TT', '99', '88', '77', '66',
    'AKs', 'AQs', 'AJs', 'ATs', 'A5s', 'A4s',
    'KQs', 'KJs', 'KTs', 'QJs', 'QTs', 'JTs', 'T9s', '98s', '87s', '76s',
    'AKo', 'AQo', 'AJo', 'KQo',
  ]),
  HJ: new Set([
    'AA', 'KK', 'QQ', 'JJ', 'TT', '99', '88', '77', '66', '55',
    'AKs', 'AQs', 'AJs', 'ATs', 'A9s', 'A5s', 'A4s', 'A3s',
    'KQs', 'KJs', 'KTs', 'K9s', 'QJs', 'QTs', 'Q9s', 'JTs', 'J9s', 'T9s', '98s', '87s', '76s', '65s',
    'AKo', 'AQo', 'AJo', 'ATo', 'KQo', 'KJo',
  ]),
  CO: new Set([
    'AA', 'KK', 'QQ', 'JJ', 'TT', '99', '88', '77', '66', '55', '44', '33', '22',
    'AKs', 'AQs', 'AJs', 'ATs', 'A9s', 'A8s', 'A7s', 'A6s', 'A5s', 'A4s', 'A3s', 'A2s',
    'KQs', 'KJs', 'KTs', 'K9s', 'K8s', 'K7s',
    'QJs', 'QTs', 'Q9s', 'Q8s', 'JTs', 'J9s', 'J8s', 'T9s', 'T8s', '98s', '97s', '87s', '76s', '65s', '54s',
    'AKo', 'AQo', 'AJo', 'ATo', 'A9o', 'KQo', 'KJo', 'KTo', 'QJo', 'QTo', 'JTo',
  ]),
  BTN: new Set([
    'AA', 'KK', 'QQ', 'JJ', 'TT', '99', '88', '77', '66', '55', '44', '33', '22',
    'AKs', 'AQs', 'AJs', 'ATs', 'A9s', 'A8s', 'A7s', 'A6s', 'A5s', 'A4s', 'A3s', 'A2s',
    'KQs', 'KJs', 'KTs', 'K9s', 'K8s', 'K7s', 'K6s', 'K5s', 'K4s', 'K3s', 'K2s',
    'QJs', 'QTs', 'Q9s', 'Q8s', 'Q7s', 'Q6s', 'Q5s', 'Q4s',
    'JTs', 'J9s', 'J8s', 'J7s', 'J6s',
    'T9s', 'T8s', 'T7s', '98s', '97s', '96s', '87s', '86s', '76s', '75s', '65s', '64s', '54s', '53s', '43s',
    'AKo', 'AQo', 'AJo', 'ATo', 'A9o', 'A8o', 'A7o', 'A6o', 'A5o', 'A4o', 'A3o', 'A2o',
    'KQo', 'KJo', 'KTo', 'K9o', 'K8o',
    'QJo', 'QTo', 'Q9o', 'JTo', 'J9o', 'T9o', '98o',
  ]),
  SB: new Set([
    'AA', 'KK', 'QQ', 'JJ', 'TT', '99', '88', '77', '66', '55', '44', '33', '22',
    'AKs', 'AQs', 'AJs', 'ATs', 'A9s', 'A8s', 'A7s', 'A6s', 'A5s', 'A4s', 'A3s', 'A2s',
    'KQs', 'KJs', 'KTs', 'K9s', 'K8s', 'K7s', 'K6s', 'K5s', 'K4s',
    'QJs', 'QTs', 'Q9s', 'Q8s', 'Q7s', 'Q6s',
    'JTs', 'J9s', 'J8s', 'J7s', 'T9s', 'T8s', 'T7s', '98s', '97s', '87s', '86s', '76s', '75s', '65s', '54s',
    'AKo', 'AQo', 'AJo', 'ATo', 'A9o', 'A8o', 'A7o', 'A5o', 'A4o',
    'KQo', 'KJo', 'KTo', 'K9o', 'QJo', 'QTo', 'Q9o', 'JTo', 'J9o', 'T9o',
  ]),
  BB: new Set([
    'AA', 'KK', 'QQ', 'JJ', 'TT', '99', '88', '77', '66', '55', '44', '33', '22',
    'AKs', 'AQs', 'AJs', 'ATs', 'A9s', 'A8s', 'A7s', 'A6s', 'A5s', 'A4s', 'A3s', 'A2s',
    'KQs', 'KJs', 'KTs', 'K9s', 'K8s', 'K7s', 'K6s', 'K5s', 'K4s', 'K3s', 'K2s',
    'QJs', 'QTs', 'Q9s', 'Q8s', 'Q7s', 'Q6s', 'Q5s', 'Q4s', 'Q3s', 'Q2s',
    'JTs', 'J9s', 'J8s', 'J7s', 'J6s', 'J5s',
    'T9s', 'T8s', 'T7s', 'T6s', '98s', '97s', '96s', '87s', '86s', '85s', '76s', '75s', '65s', '64s', '54s', '53s', '43s',
    'AKo', 'AQo', 'AJo', 'ATo', 'A9o', 'A8o', 'A7o', 'A6o', 'A5o', 'A4o', 'A3o', 'A2o',
    'KQo', 'KJo', 'KTo', 'K9o', 'K8o', 'K7o',
    'QJo', 'QTo', 'Q9o', 'Q8o', 'JTo', 'J9o', 'J8o', 'T9o', 'T8o', '98o', '87o',
  ]),
};

/** Premium value 3-bet + polarized blocker 3-bet hands */
export const THREE_BET_VALUE = new Set(['AA', 'KK', 'QQ', 'JJ', 'TT', 'AKs', 'AQs', 'AJs', 'KQs', 'AKo', 'AQo']);
export const THREE_BET_BLUFF = new Set(['A5s', 'A4s', 'A3s', 'K9s', 'Q9s', 'J9s', '76s', '65s', '54s']);
export const FOUR_BET_CORE = new Set(['AA', 'KK', 'QQ', 'AKs', 'AKo', 'A5s']);
export const CALL_VS_3BET = new Set([
  'JJ', 'TT', '99', '88', '77', 'AQs', 'AJs', 'ATs', 'KQs', 'KJs', 'QJs', 'JTs', 'T9s', '98s', 'AQo',
]);

/**
 * Chen Formula inspired normalized preflop hand strength score in [0, 100].
 * Useful for both heuristics and explaining starting-hand tier to learners.
 */
/**
 * Heads-up hand ranking. Versus a single random hand, high cards, pairs and suitedness matter
 * far more than connectivity, so offsuit Kx / Qx are opens while 6-max-style speculative
 * offsuit connectors are not. Used to derive HU percentage ranges below.
 */
function headsUpScore(high: number, low: number, suited: boolean): number {
  if (high === low) return 2 * high + 14;
  const gap = high - low - 1;
  const gapPenalty = [0, 0.5, 1, 1.8][gap] ?? 2.5;
  return (
    high + (high === 14 ? 2 : 0) + 0.55 * low + (suited ? 4 : 0) - gapPenalty + (gap <= 1 && high <= 11 ? 1 : 0)
  );
}

const RANK_CHARS = 'AKQJT98765432';
const HU_ORDER: Array<{ notation: string; combos: number }> = (() => {
  const list: Array<{ notation: string; combos: number; score: number }> = [];
  for (let i = 0; i < 13; i++) {
    for (let j = i; j < 13; j++) {
      const hi = 14 - i;
      const lo = 14 - j;
      if (i === j) {
        list.push({ notation: RANK_CHARS[i] + RANK_CHARS[j], combos: 6, score: headsUpScore(hi, lo, false) });
      } else {
        list.push({ notation: `${RANK_CHARS[i]}${RANK_CHARS[j]}s`, combos: 4, score: headsUpScore(hi, lo, true) });
        list.push({ notation: `${RANK_CHARS[i]}${RANK_CHARS[j]}o`, combos: 12, score: headsUpScore(hi, lo, false) });
      }
    }
  }
  return list.sort((a, b) => b.score - a.score);
})();

export function huTopPercent(pct: number): Set<string> {
  const out = new Set<string>();
  let combos = 0;
  for (const h of HU_ORDER) {
    if ((combos / 1326) * 100 >= pct) break;
    combos += h.combos;
    out.add(h.notation);
  }
  return out;
}

/**
 * Heads-up (2 players) ranges at ~100BB. The button (= SB) raises most hands, and the BB
 * defends wide because of the price. 6-max charts are far too tight here.
 */
export const HU_RANGES = {
  /** BTN/SB open-raise ~80% */
  btnOpen: huTopPercent(80),
  /** BB continue (call + 3-bet) vs a ~2.5x open, ~70% */
  bbDefend: huTopPercent(70),
  /** BB 3-bet for value ~11% (plus suited-wheel-ace bluffs) */
  bbThreeBet: huTopPercent(11),
  /** BB raise when the button limps, ~30% */
  bbIsoVsLimp: huTopPercent(30),
  /** BTN continue (call + 4-bet) vs a 3-bet, ~38% */
  btnVs3bet: huTopPercent(38),
  /** 4-bet core */
  fourBet: huTopPercent(5),
};

function getHeadsUpAdvice(notation: string, position: Position, streetRaiseCount: number, toCall: number): PreflopAdvice {
  const isButton = position === 'BTN' || position === 'SB';
  const inRfiRange = HU_RANGES.btnOpen.has(notation);
  if (streetRaiseCount <= 1) {
    if (isButton) {
      return HU_RANGES.btnOpen.has(notation)
        ? {
            notation,
            bucket: 'raise',
            recommendedAction: 'raise',
            inRfiRange: true,
            reasonZh: `單挑時按鈕（小盲）每手都有位置優勢，約 80% 的手牌都應該加注開池；${notation} 在範圍內，加注 2.5BB。`,
          }
        : {
            notation,
            bucket: 'fold',
            recommendedAction: 'fold',
            inRfiRange: false,
            reasonZh: `單挑按鈕只棄掉最差的約 20% 手牌（不連接的低張雜色牌），${notation} 屬於這一類。`,
          };
    }
    if (toCall === 0) {
      return HU_RANGES.bbIsoVsLimp.has(notation)
        ? {
            notation,
            bucket: 'raise',
            recommendedAction: 'raise',
            inRfiRange,
            reasonZh: `按鈕平跟代表範圍偏弱，${notation} 在大盲夠強，加注到約 3.5BB 拿價值。`,
          }
        : {
            notation,
            bucket: 'call',
            recommendedAction: 'check',
            inRfiRange,
            reasonZh: '按鈕平跟，大盲免費過牌看翻牌。',
          };
    }
  }
  if (streetRaiseCount === 2) {
    if (!isButton) {
      if (HU_RANGES.bbThreeBet.has(notation)) {
        return { notation, bucket: 'threebet', recommendedAction: 'raise', inRfiRange, reasonZh: `單挑時按鈕開池範圍很寬（約 80%），${notation} 是大盲 3-Bet 價值牌。` };
      }
      if (THREE_BET_BLUFF.has(notation)) {
        return { notation, bucket: 'mixed', recommendedAction: 'raise', inRfiRange, reasonZh: `${notation} 有 A 阻擋牌或同花連接性，單挑大盲可混合 3-Bet 詐唬與跟注。` };
      }
      if (HU_RANGES.bbDefend.has(notation)) {
        return { notation, bucket: 'call', recommendedAction: 'call', inRfiRange, reasonZh: `大盲已投入 1BB，只需約 30% 勝率就能跟注；面對單挑寬開池，${notation} 應防守。` };
      }
      return { notation, bucket: 'fold', recommendedAction: 'fold', inRfiRange, reasonZh: `即使單挑大盲要防守很寬，${notation} 仍屬最底部約 30%，棄牌。` };
    }
    // Button limped and BB raised
    if (HU_RANGES.bbThreeBet.has(notation)) {
      return { notation, bucket: 'threebet', recommendedAction: 'raise', inRfiRange, reasonZh: `${notation} 夠強，對大盲的加注再加注。` };
    }
    return HU_RANGES.btnVs3bet.has(notation)
      ? { notation, bucket: 'call', recommendedAction: 'call', inRfiRange, reasonZh: `有位置優勢，${notation} 可跟注大盲的加注。` }
      : { notation, bucket: 'fold', recommendedAction: 'fold', inRfiRange, reasonZh: `${notation} 面對加注太弱，棄牌。` };
  }
  // Facing a 3-bet or more
  if (HU_RANGES.fourBet.has(notation) || FOUR_BET_CORE.has(notation)) {
    return { notation, bucket: 'threebet', recommendedAction: 'raise', inRfiRange, reasonZh: `${notation} 在單挑是頂級牌，繼續加注或全下。` };
  }
  const continueSet = streetRaiseCount === 3 && isButton ? HU_RANGES.btnVs3bet : HU_RANGES.bbThreeBet;
  return continueSet.has(notation)
    ? { notation, bucket: 'call', recommendedAction: 'call', inRfiRange, reasonZh: `單挑的 3-Bet 範圍比 6 人桌寬很多，${notation} 有足夠勝率跟注。` }
    : { notation, bucket: 'fold', recommendedAction: 'fold', inRfiRange, reasonZh: `面對再加注，${notation} 勝率不足，棄牌。` };
}

export function getPreflopHandStrength(c1: Card, c2: Card): {
  notation: string;
  score: number;
  tier: 'S' | 'A' | 'B' | 'C' | 'D';
  tierLabelZh: string;
} {
  const notation = toStartingHandNotation(c1, c2);
  const high = Math.max(c1.rank, c2.rank);
  const low = Math.min(c1.rank, c2.rank);
  const suited = c1.suit === c2.suit;
  const pair = high === low;

  // Base Chen-style points
  const highPts =
    high === 14 ? 10 : high === 13 ? 8 : high === 12 ? 7 : high === 11 ? 6 : high / 2;

  let pts = pair ? Math.max(5, highPts * 2) : highPts;
  if (suited && !pair) pts += 2;

  const gap = high - low - 1;
  if (!pair) {
    if (gap === 1) pts -= 1;
    else if (gap === 2) pts -= 2;
    else if (gap === 3) pts -= 4;
    else if (gap >= 4) pts -= 5;
    if (gap <= 1 && high < 12) pts += 1; // straight connectivity bonus
  }

  // Normalize roughly from [-1, 20] -> [5, 100]
  const score = Math.max(5, Math.min(100, Math.round(((pts + 1) / 21) * 100)));

  let tier: 'S' | 'A' | 'B' | 'C' | 'D' = 'D';
  let tierLabelZh = '邊緣牌 (Marginal：只適合後位或特定情況)';
  if (score >= 82 || ['AA', 'KK', 'QQ', 'JJ', 'AKs', 'AKo'].includes(notation)) {
    tier = 'S';
    tierLabelZh = '頂級怪物牌 (Premium)';
  } else if (score >= 66) {
    tier = 'A';
    tierLabelZh = '強起手牌 (Strong)';
  } else if (score >= 52) {
    tier = 'B';
    tierLabelZh = '可玩/位置牌 (Playable)';
  } else if (score >= 38) {
    tier = 'C';
    tierLabelZh = '投機牌 (Speculative：後位偷盲 / 便宜看牌)';
  }

  return { notation, score, tier, tierLabelZh };
}

export interface PreflopAdvice {
  notation: string;
  bucket: PreflopActionBucket;
  recommendedAction: 'fold' | 'call' | 'raise' | 'check';
  inRfiRange: boolean;
  reasonZh: string;
}

/**
 * Gives GTO-grounded preflop advice based on position & raise level.
 * streetRaiseCount: 1 = unopened pot (only BB), 2 = facing 1 open raise, 3+ = facing 3-bet or more.
 */
export function getPreflopGtoAdvice(
  c1: Card,
  c2: Card,
  position: Position,
  streetRaiseCount: number,
  toCall: number,
  isHeadsUp = false,
  openerPosition?: Position,
): PreflopAdvice {
  const notation = toStartingHandNotation(c1, c2);
  if (isHeadsUp) return getHeadsUpAdvice(notation, position, streetRaiseCount, toCall);
  const rfiSet = RFI_RANGES[position] ?? RFI_RANGES.CO;
  const inRfiRange = rfiSet.has(notation);

  // Case 1: Unopened pot (RFI or limped pot)
  if (streetRaiseCount <= 1) {
    if (toCall === 0) {
      // BB option with no raise
      if (THREE_BET_VALUE.has(notation) || RFI_RANGES.UTG.has(notation)) {
        return {
          notation,
          bucket: 'raise',
          recommendedAction: 'raise',
          inRfiRange: true,
          reasonZh: `你在 ${position} 拿到強牌 ${notation}，面對無人加注應主動隔離加注 (Iso-Raise) 建立價值底池。`,
        };
      }
      return {
        notation,
        bucket: 'call',
        recommendedAction: 'check',
        inRfiRange,
        reasonZh: `大盲免費看翻牌 (Check) 實現底池權益，保留範圍平衡。`,
      };
    }

    if (inRfiRange) {
      return {
        notation,
        bucket: 'raise',
        recommendedAction: 'raise',
        inRfiRange: true,
        reasonZh: `${notation} 位於 ${position} 的標準 GTO 開池範圍 (RFI) 內，建議直接加注 (Open-Raise 2.5BB) 而不是平跟 (Limp)。`,
      };
    }
    return {
      notation,
      bucket: 'fold',
      recommendedAction: 'fold',
      inRfiRange: false,
      reasonZh: `${notation} 在 ${position} 位置偏弱，長期入池容易被後面位置的強範圍壓制 (Dominated)，紀律棄牌是正 EV 選擇。`,
    };
  }

  // Case 2: Facing an Open Raise (2-bet) -> 3-Bet / Call / Fold
  if (streetRaiseCount === 2) {
    const earlyOpener = !isHeadsUp && (openerPosition === 'UTG' || openerPosition === 'HJ');
    const openerLabel = openerPosition ? `${openerPosition} 開池` : '開池加注';
    if (earlyOpener) {
      // Versus a tight early-position range: no light 3-bets, and a tighter flatting range
      const tightValue = THREE_BET_VALUE.has(notation) && !['TT', 'AJs', 'KQs', 'AQo'].includes(notation);
      if (tightValue) {
        return {
          notation,
          bucket: 'threebet',
          recommendedAction: 'raise',
          inRfiRange,
          reasonZh: `面對 ${openerLabel}（範圍很緊，約 16–20%），${notation} 仍是 3-Bet 價值牌。`,
        };
      }
      const flatSet = position === 'BB' ? RFI_RANGES.CO : RFI_RANGES.UTG;
      if (flatSet.has(notation) && notation !== 'AJo' && notation !== 'KQo') {
        return {
          notation,
          bucket: 'call',
          recommendedAction: 'call',
          inRfiRange,
          reasonZh: `面對 ${openerLabel}，${notation} 有足夠的可玩性跟注，但不夠強到 3-Bet；注意被壓制 (Domination) 的風險。`,
        };
      }
      return {
        notation,
        bucket: 'fold',
        recommendedAction: 'fold',
        inRfiRange,
        reasonZh: `${openerLabel} 的範圍很強，${notation} 常被壓制（例如 AJo 對上 AQ/AK），長期是負 EV，應棄牌。`,
      };
    }
    if (THREE_BET_VALUE.has(notation)) {
      return {
        notation,
        bucket: 'threebet',
        recommendedAction: 'raise',
        inRfiRange,
        reasonZh: `${notation} 是頂級價值牌，面對開池加注應進行 3-Bet 拿價值並保護底池權益。`,
      };
    }
    if (THREE_BET_BLUFF.has(notation) && (position === 'BTN' || position === 'SB' || position === 'BB' || position === 'CO')) {
      return {
        notation,
        bucket: 'mixed',
        recommendedAction: 'raise',
        inRfiRange,
        reasonZh: `${notation} 具備阻擋牌 (Blocker) 或同花順子潛力，在 ${position} 可作為極化 3-Bet 詐唬或混合跟注。`,
      };
    }
    if (position === 'BB' && RFI_RANGES.BB.has(notation)) {
      return {
        notation,
        bucket: 'call',
        recommendedAction: 'call',
        inRfiRange: true,
        reasonZh: `你在 BB 已投入 1BB，擁有較佳底池賠率，${notation} 屬於標準 BB 防守範圍，建議跟注看翻牌。`,
      };
    }
    if (RFI_RANGES.HJ.has(notation) || (position === 'BTN' && RFI_RANGES.CO.has(notation))) {
      return {
        notation,
        bucket: 'call',
        recommendedAction: 'call',
        inRfiRange,
        reasonZh: `${notation} 在 ${position} 有良好可玩性（尤其有位置優勢），適合跟注 (Cold Call) 進翻牌。`,
      };
    }
    return {
      notation,
      bucket: 'fold',
      recommendedAction: 'fold',
      inRfiRange,
      reasonZh: `面對開池加注時，${notation} 在 ${position} 的反向隱含賠率過高，建議果斷棄牌。`,
    };
  }

  // Case 3: Facing 3-Bet or 4-Bet
  if (FOUR_BET_CORE.has(notation)) {
    return {
      notation,
      bucket: 'threebet',
      recommendedAction: 'raise',
      inRfiRange,
      reasonZh: `面對 3-Bet，${notation} 屬於頂級 4-Bet 範圍，應繼續加注施壓或全下。`,
    };
  }
  if (CALL_VS_3BET.has(notation)) {
    return {
      notation,
      bucket: 'call',
      recommendedAction: 'call',
      inRfiRange,
      reasonZh: `${notation} 面對 3-Bet 具備足夠抗衡力與翻後可玩性，適合跟注防守。`,
    };
  }
  return {
    notation,
    bucket: 'fold',
    recommendedAction: 'fold',
    inRfiRange,
    reasonZh: `面對 3-Bet/4-Bet 的極強範圍，${notation} 明顯落後，紀律棄牌能大幅減少大底池 EV 流失。`,
  };
}

export interface RangeCell {
  row: number;
  col: number;
  notation: string;
  bucket: PreflopActionBucket;
}

/**
 * Generates the full 13x13 GTO range matrix for the Web UI Heat-Map.
 */
export function buildRangeMatrix(
  position: Position,
  streetRaiseCount = 1,
  isHeadsUp = false,
): { position: Position; cells: RangeCell[]; openPct: number } {
  const cells: RangeCell[] = [];
  let inCombos = 0;

  for (let r = 0; r < 13; r++) {
    for (let c = 0; c < 13; c++) {
      const r1 = MATRIX_RANKS[r];
      const r2 = MATRIX_RANKS[c];
      let notation: string;
      let combos: number;
      if (r === c) {
        notation = `${r1}${r2}`;
        combos = 6;
      } else if (r < c) {
        notation = `${r1}${r2}s`;
        combos = 4;
      } else {
        notation = `${r2}${r1}o`;
        combos = 12;
      }

      let bucket: PreflopActionBucket = 'fold';
      if (isHeadsUp) {
        const advice = getHeadsUpAdvice(notation, position, streetRaiseCount, position === 'BB' ? 0 : 1);
        bucket = advice.bucket === 'call' && advice.recommendedAction === 'check' ? 'fold' : advice.bucket;
        if (bucket !== 'fold') inCombos += bucket === 'mixed' ? combos * 0.5 : combos;
      } else if (streetRaiseCount <= 1) {
        if (RFI_RANGES[position].has(notation)) {
          bucket = 'raise';
          inCombos += combos;
        }
      } else if (streetRaiseCount === 2) {
        if (THREE_BET_VALUE.has(notation)) {
          bucket = 'threebet';
          inCombos += combos;
        } else if (THREE_BET_BLUFF.has(notation) && position !== 'UTG') {
          bucket = 'mixed';
          inCombos += combos * 0.5;
        } else if (
          (position === 'BB' && RFI_RANGES.BB.has(notation)) ||
          RFI_RANGES.HJ.has(notation)
        ) {
          bucket = 'call';
          inCombos += combos;
        }
      } else {
        if (FOUR_BET_CORE.has(notation)) {
          bucket = 'threebet';
          inCombos += combos;
        } else if (CALL_VS_3BET.has(notation)) {
          bucket = 'call';
          inCombos += combos;
        }
      }

      cells.push({ row: r, col: c, notation, bucket });
    }
  }

  return {
    position,
    cells,
    openPct: Number(((inCombos / 1326) * 100).toFixed(1)),
  };
}
