import { createDeck, toStartingHandNotation } from '../engine/deck.ts';
import { evaluateHandScoreFast } from '../engine/evaluator.ts';
import type { ActionRecord, Card, GameState, Position, Street } from '../engine/types.ts';
import {
  CALL_VS_3BET,
  FOUR_BET_CORE,
  HU_RANGES,
  MATRIX_RANKS,
  RFI_RANGES,
  THREE_BET_BLUFF,
  THREE_BET_VALUE,
  getPreflopHandStrength,
} from './ranges.ts';

/**
 * Range model: infers each opponent's weighted hand range purely from PUBLIC information
 * (position + the actions they took on each street), then runs Monte Carlo equity
 * against those ranges instead of against random hands.
 *
 * This is what makes the coach's equity numbers meaningful: JJ facing a UTG 3-bet is
 * not 49% against "3 random hands" — it is ~40% against a 3-bet range.
 */

export interface Combo {
  c1: Card;
  c2: Card;
  i1: number;
  i2: number;
  notation: string;
}

export interface WeightedRange {
  combos: Combo[];
  weights: Float64Array;
}

export interface RangeEstimate {
  seatIndex: number;
  playerName: string;
  position: Position;
  /** Human-readable action line, e.g. "CO 開池 → 翻牌 C-Bet 33%" */
  lineZh: string;
  /** Percentage of all 1326 combos (weighted) still in range after preflop + postflop narrowing */
  widthPct: number;
  range: WeightedRange;
}

export function cardIndex(c: Card): number {
  const s = c.suit === 's' ? 0 : c.suit === 'h' ? 1 : c.suit === 'd' ? 2 : 3;
  return s * 13 + (c.rank - 2);
}

const DECK = createDeck();
const DECK_BY_INDEX: Card[] = new Array(52);
for (const c of DECK) DECK_BY_INDEX[cardIndex(c)] = c;

export const ALL_COMBOS: Combo[] = (() => {
  const out: Combo[] = [];
  for (let a = 0; a < 52; a++) {
    for (let b = a + 1; b < 52; b++) {
      const c1 = DECK_BY_INDEX[a];
      const c2 = DECK_BY_INDEX[b];
      out.push({ c1, c2, i1: a, i2: b, notation: toStartingHandNotation(c1, c2) });
    }
  }
  return out;
})();

/** All 169 starting-hand notations ordered strongest → weakest (for top-X% ranges). */
const NOTATION_RANKING: string[] = (() => {
  const seen = new Map<string, number>();
  for (const combo of ALL_COMBOS) {
    if (!seen.has(combo.notation)) {
      seen.set(combo.notation, getPreflopHandStrength(combo.c1, combo.c2).score);
    }
  }
  return Array.from(seen.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([n]) => n);
})();

const COMBOS_PER_NOTATION = (n: string): number => (n.length === 2 ? 6 : n.endsWith('s') ? 4 : 12);

function topPercentSet(pct: number): Set<string> {
  const target = (Math.max(1, Math.min(100, pct)) / 100) * 1326;
  const out = new Set<string>();
  let acc = 0;
  for (const n of NOTATION_RANKING) {
    if (acc >= target) break;
    out.add(n);
    acc += COMBOS_PER_NOTATION(n);
  }
  return out;
}

type PreflopRole =
  | 'unknown'
  | 'open'
  | 'iso'
  | 'limp'
  | 'call-open'
  | 'threebet'
  | 'call-3bet'
  | 'fourbet'
  | 'call-4bet'
  | 'fivebet'
  | 'bb-check'
  | 'shove';

const ROLE_LABEL: Record<PreflopRole, string> = {
  unknown: '尚未行動',
  open: '開池加注',
  iso: '隔離加注',
  limp: '平跟 Limp',
  'call-open': '跟注開池',
  threebet: '3-Bet',
  'call-3bet': '跟注 3-Bet',
  fourbet: '4-Bet',
  'call-4bet': '跟注 4-Bet',
  fivebet: '5-Bet / 全下',
  'bb-check': '大盲過牌',
  shove: '短碼全下',
};

/** Returns notation → weight (0..1) for a preflop role. */
function headsUpRoleWeights(role: PreflopRole): ((n: string) => number) | null {
  switch (role) {
    case 'open':
      return (n) => (HU_RANGES.btnOpen.has(n) ? 1 : 0);
    case 'limp':
      return (n) => (HU_RANGES.bbThreeBet.has(n) ? 0.2 : HU_RANGES.btnOpen.has(n) ? 0.5 : 0.1);
    case 'call-open':
      return (n) => (HU_RANGES.bbThreeBet.has(n) ? 0.3 : HU_RANGES.bbDefend.has(n) ? 1 : 0);
    case 'threebet':
      return (n) => (HU_RANGES.bbThreeBet.has(n) ? 1 : THREE_BET_BLUFF.has(n) ? 0.6 : HU_RANGES.bbIsoVsLimp.has(n) ? 0.15 : 0);
    case 'iso':
      return (n) => (HU_RANGES.bbIsoVsLimp.has(n) ? 1 : 0);
    case 'call-3bet':
      return (n) => (HU_RANGES.fourBet.has(n) ? 0.4 : HU_RANGES.btnVs3bet.has(n) ? 1 : 0);
    case 'bb-check':
      return (n) => (HU_RANGES.bbIsoVsLimp.has(n) ? 0.2 : 1);
    default:
      return null;
  }
}

function roleWeights(role: PreflopRole, position: Position, shovePct = 20, headsUp = false): (n: string) => number {
  if (headsUp) {
    const hu = headsUpRoleWeights(role);
    if (hu) return hu;
  }
  switch (role) {
    case 'open': {
      const set = RFI_RANGES[position === 'BB' ? 'SB' : position] ?? RFI_RANGES.CO;
      return (n) => (set.has(n) ? 1 : 0);
    }
    case 'iso': {
      const set = RFI_RANGES[position === 'BB' || position === 'SB' ? 'HJ' : position];
      return (n) => (set.has(n) && RFI_RANGES.CO.has(n) ? 1 : 0);
    }
    case 'limp': {
      return (n) => (THREE_BET_VALUE.has(n) ? 0.25 : RFI_RANGES.BB.has(n) ? 1 : 0.15);
    }
    case 'call-open': {
      const base = position === 'BB' ? RFI_RANGES.BB : position === 'SB' ? RFI_RANGES.CO : RFI_RANGES.HJ;
      return (n) => {
        if (THREE_BET_VALUE.has(n)) return n === 'AA' || n === 'KK' ? 0.15 : 0.4;
        if (base.has(n)) return 1;
        return n.length === 2 ? 1 : 0; // small pairs set-mine
      };
    }
    case 'threebet':
      return (n) =>
        THREE_BET_VALUE.has(n)
          ? 1
          : THREE_BET_BLUFF.has(n)
            ? 0.55
            : ['99', '88', 'ATs', 'KJs', 'KQo', 'AJo', 'QJs'].includes(n)
              ? 0.3
              : 0;
    case 'call-3bet':
      return (n) => (CALL_VS_3BET.has(n) ? 1 : ['QQ', 'AKs', 'AKo'].includes(n) ? 0.45 : 0);
    case 'fourbet':
      return (n) =>
        FOUR_BET_CORE.has(n) ? 1 : n === 'JJ' ? 0.4 : n === 'A4s' || n === 'AQs' ? 0.3 : 0;
    case 'call-4bet':
      return (n) =>
        ['QQ', 'JJ', 'AKs', 'AKo', 'AQs'].includes(n) ? 1 : n === 'KK' ? 0.5 : n === 'TT' ? 0.4 : 0;
    case 'fivebet':
      return (n) => (['AA', 'KK', 'QQ', 'AKs', 'AKo'].includes(n) ? 1 : n === 'JJ' ? 0.5 : 0);
    case 'shove': {
      const set = topPercentSet(shovePct);
      return (n) => (set.has(n) ? 1 : 0);
    }
    case 'bb-check':
      return (n) => (THREE_BET_VALUE.has(n) ? 0.25 : 1);
    default:
      return () => 1;
  }
}

/** Cheap draw detector on 5–6 known cards: 0 none, 1 weak (gutshot), 2 strong (FD / OESD). */
function drawStrength(c1: Card, c2: Card, board: readonly Card[]): number {
  if (board.length >= 5) return 0;
  const suitCounts = [0, 0, 0, 0];
  const holeSuit = [0, 0, 0, 0];
  let mask = 0;
  const all = [c1, c2, ...board];
  for (const c of all) {
    const s = c.suit === 's' ? 0 : c.suit === 'h' ? 1 : c.suit === 'd' ? 2 : 3;
    suitCounts[s]++;
    mask |= 1 << c.rank;
    if (c === c1 || c === c2) holeSuit[s]++;
  }
  if (c1.rank === 14 || c2.rank === 14 || board.some((c) => c.rank === 14)) mask |= 1 << 1;
  for (let s = 0; s < 4; s++) {
    if (suitCounts[s] === 4 && holeSuit[s] > 0) return 2;
  }
  let completing = 0;
  for (let r = 2; r <= 14; r++) {
    if (mask & (1 << r)) continue;
    const m = mask | (1 << r) | (r === 14 ? 1 << 1 : 0);
    for (let low = 1; low <= 10; low++) {
      const window = 0b11111 << low;
      if ((m & window) === window) {
        completing++;
        break;
      }
    }
  }
  if (completing >= 2) return 2;
  if (completing === 1) return 1;
  return 0;
}

interface StreetActions {
  street: Street;
  actions: ActionRecord[];
}

function boardForStreet(board: readonly Card[], street: Street): Card[] {
  if (street === 'flop') return board.slice(0, 3);
  if (street === 'turn') return board.slice(0, 4);
  return board.slice(0, 5);
}

/**
 * Narrows a range given what a seat did on one postflop street.
 * Bigger bets/raises → more polarized and stronger; calls remove the bottom (air);
 * checks slightly cap the range (strong hands sometimes slow-play).
 */
function narrowForStreet(
  combos: Combo[],
  weights: Float64Array,
  board: Card[],
  actions: ActionRecord[],
  street: Street,
): void {
  if (actions.length === 0 || board.length < 3) return;

  const scores = new Float64Array(combos.length);
  const draws = new Uint8Array(combos.length);
  const order: number[] = [];
  const buf: Card[] = [];
  for (let i = 0; i < combos.length; i++) {
    if (weights[i] <= 0) continue;
    buf.length = 0;
    buf.push(combos[i].c1, combos[i].c2, ...board);
    scores[i] = evaluateHandScoreFast(buf);
    draws[i] = drawStrength(combos[i].c1, combos[i].c2, board);
    order.push(i);
  }
  order.sort((a, b) => scores[a] - scores[b]);

  // Weighted percentile (0 = worst, 1 = best) by made-hand strength.
  const pct = new Float64Array(combos.length);
  let total = 0;
  for (const i of order) total += weights[i];
  let acc = 0;
  for (const i of order) {
    acc += weights[i];
    pct[i] = total > 0 ? acc / total : 0;
  }

  const aggressive = actions.filter((a) => a.type === 'bet' || a.type === 'raise' || a.type === 'all-in');
  const lastAggro = aggressive[aggressive.length - 1];
  const called = actions.some((a) => a.type === 'call');
  const checked = actions.some((a) => a.type === 'check');
  const isRiver = street === 'river';

  for (const i of order) {
    let f = 1;
    const p = pct[i];
    const d = draws[i];
    if (lastAggro) {
      const potBefore = Math.max(1, lastAggro.potAfter - lastAggro.amount);
      const size = lastAggro.amount / potBefore;
      const isRaise = lastAggro.type === 'raise' || aggressive.length > 1;
      const valueTop = isRaise ? 0.2 : Math.max(0.22, Math.min(0.48, 0.5 - 0.17 * Math.min(size, 1.6)));
      if (p >= 1 - valueTop) f = 1;
      else if (d === 2) f = isRaise ? 0.45 : 0.75;
      else if (d === 1) f = isRaise ? 0.15 : 0.3;
      else f = isRiver ? 0.14 : isRaise ? 0.06 : 0.12;
    } else if (called) {
      if (p >= 0.4) f = 1;
      else if (d === 2) f = 0.95;
      else if (d === 1) f = 0.55;
      else f = p >= 0.25 ? 0.4 : 0.12;
    } else if (checked) {
      f = p >= 0.9 ? 0.45 : 1;
    }
    weights[i] *= f;
  }
}

function describeAggroSize(a: ActionRecord): string {
  const potBefore = Math.max(1, a.potAfter - a.amount);
  const pct = Math.round((a.amount / potBefore) * 100);
  return `${pct}%池`;
}

const STREET_ZH: Record<Street, string> = {
  preflop: '翻前',
  flop: '翻牌',
  turn: '轉牌',
  river: '河牌',
  showdown: '攤牌',
};

/**
 * Infers a seat's weighted range from public information only.
 * `deadCards` (observer's own hole cards + board) are removed from the range.
 */
export function inferSeatRange(
  state: GameState,
  seatIndex: number,
  deadCards: readonly Card[],
): RangeEstimate {
  const seat = state.seats[seatIndex];
  const bb = Math.max(1, state.config.bigBlind);
  const dead = new Set(deadCards.map(cardIndex));

  // ---------- Preflop role ----------
  const preflop = state.actions.filter((a) => a.street === 'preflop');
  let raiseCount = 0;
  let limpers = 0;
  const roles: PreflopRole[] = [];
  let shovePct = 20;
  for (const a of preflop) {
    const isAggro = a.type === 'raise' || a.type === 'bet' || a.type === 'all-in';
    if (a.seatIndex === seatIndex) {
      if (isAggro) {
        const stackBb = a.totalStreetBet / bb;
        if (a.type === 'all-in' && stackBb <= 18 && raiseCount <= 1) {
          roles.push('shove');
          shovePct = Math.max(12, Math.min(45, 60 - stackBb * 2.6));
        } else if (raiseCount === 0) roles.push(limpers > 0 ? 'iso' : 'open');
        else if (raiseCount === 1) roles.push('threebet');
        else if (raiseCount === 2) roles.push('fourbet');
        else roles.push('fivebet');
      } else if (a.type === 'call') {
        if (raiseCount === 0) roles.push('limp');
        else if (raiseCount === 1) roles.push('call-open');
        else if (raiseCount === 2) roles.push('call-3bet');
        else roles.push('call-4bet');
      } else if (a.type === 'check' && seat.position === 'BB') {
        roles.push('bb-check');
      }
    }
    if (isAggro) raiseCount++;
    else if (a.type === 'call' && raiseCount === 0) limpers++;
  }

  const weights = new Float64Array(ALL_COMBOS.length);
  const headsUp = state.seats.filter((s) => !s.sittingOut).length === 2;
  const roleFns = roles.map((r) => roleWeights(r, seat.position, shovePct, headsUp));
  for (let i = 0; i < ALL_COMBOS.length; i++) {
    const c = ALL_COMBOS[i];
    if (dead.has(c.i1) || dead.has(c.i2)) continue;
    let w = 1;
    for (const fn of roleFns) w *= fn(c.notation);
    weights[i] = w;
  }

  const lineParts: string[] = [];
  const noInfoLabel = seat.position === 'BB' || seat.position === 'SB' ? '盲注（翻前無額外資訊）' : ROLE_LABEL.unknown;
  lineParts.push(`${seat.position} ${roles.length ? roles.map((r) => ROLE_LABEL[r]).join('→') : noInfoLabel}`);

  // ---------- Postflop narrowing ----------
  const streets: StreetActions[] = (['flop', 'turn', 'river'] as Street[]).map((st) => ({
    street: st,
    actions: state.actions.filter((a) => a.street === st && a.seatIndex === seatIndex),
  }));
  for (const st of streets) {
    if (st.actions.length === 0) continue;
    const b = boardForStreet(state.board, st.street);
    if (b.length < 3) continue;
    narrowForStreet(ALL_COMBOS, weights, b, st.actions, st.street);
    const aggro = st.actions.filter((a) => a.type === 'bet' || a.type === 'raise' || a.type === 'all-in');
    const last = aggro[aggro.length - 1];
    const label = last
      ? `${last.type === 'raise' ? '加注' : last.type === 'all-in' ? '全下' : '下注'} ${describeAggroSize(last)}`
      : st.actions.some((a) => a.type === 'call')
        ? '跟注'
        : '過牌';
    lineParts.push(`${STREET_ZH[st.street]}${label}`);
  }

  let sum = 0;
  for (let i = 0; i < weights.length; i++) sum += weights[i];
  // Guard against an over-narrowed (empty) range: fall back to "any two cards".
  if (sum <= 0.5) {
    for (let i = 0; i < ALL_COMBOS.length; i++) {
      const c = ALL_COMBOS[i];
      weights[i] = dead.has(c.i1) || dead.has(c.i2) ? 0 : 1;
    }
    sum = weights.reduce((acc, w) => acc + w, 0);
  }

  return {
    seatIndex,
    playerName: seat.name,
    position: seat.position,
    lineZh: lineParts.join(' → '),
    widthPct: Number(((sum / 1326) * 100).toFixed(1)),
    range: { combos: ALL_COMBOS, weights },
  };
}

/** A "calling range": the top `defendFrac` of a range by current made-hand strength (draws count as decent). */
export function topOfRange(range: WeightedRange, board: readonly Card[], defendFrac: number): WeightedRange {
  const { combos, weights } = range;
  const out = new Float64Array(weights.length);
  if (board.length < 3) {
    // Preflop: rank by starting-hand score
    const idx: number[] = [];
    for (let i = 0; i < combos.length; i++) if (weights[i] > 0) idx.push(i);
    const sc = (i: number) => getPreflopHandStrength(combos[i].c1, combos[i].c2).score;
    idx.sort((a, b) => sc(b) - sc(a));
    let total = 0;
    for (const i of idx) total += weights[i];
    let acc = 0;
    for (const i of idx) {
      if (acc / Math.max(1e-9, total) >= defendFrac) break;
      out[i] = weights[i];
      acc += weights[i];
    }
    return { combos, weights: out };
  }

  const strength: Array<[number, number]> = [];
  const buf: Card[] = [];
  for (let i = 0; i < combos.length; i++) {
    if (weights[i] <= 0) continue;
    buf.length = 0;
    buf.push(combos[i].c1, combos[i].c2, ...board);
    let s = evaluateHandScoreFast(buf);
    const d = drawStrength(combos[i].c1, combos[i].c2, board);
    // Treat a strong draw like a medium pair; a gutshot like a weak pair
    if (d === 2) s = Math.max(s, 1 * 759375 + 9 * 50625);
    else if (d === 1) s = Math.max(s, 1 * 759375 + 4 * 50625);
    strength.push([i, s]);
  }
  strength.sort((a, b) => b[1] - a[1]);
  let total = 0;
  for (const [i] of strength) total += weights[i];
  let acc = 0;
  for (const [i] of strength) {
    if (acc / Math.max(1e-9, total) >= defendFrac) break;
    out[i] = weights[i];
    acc += weights[i];
  }
  return { combos, weights: out };
}

export interface RangeEquityResult {
  equityPct: number;
  winPct: number;
  tiePct: number;
  iterations: number;
  opponents: number;
}

/**
 * Monte Carlo equity of `heroCards` vs one weighted range per opponent.
 * Card conflicts between sampled ranges are resolved by rejection sampling.
 */
export function equityVsRanges(
  heroCards: readonly Card[],
  board: readonly Card[],
  ranges: readonly WeightedRange[],
  iterations = 900,
): RangeEquityResult {
  if (heroCards.length < 2 || ranges.length === 0) {
    return { equityPct: 0, winPct: 0, tiePct: 0, iterations: 0, opponents: ranges.length };
  }

  // Build cumulative-weight samplers
  const samplers = ranges.map((r) => {
    const idx: number[] = [];
    const cum: number[] = [];
    let acc = 0;
    for (let i = 0; i < r.combos.length; i++) {
      const w = r.weights[i];
      if (w > 0) {
        acc += w;
        idx.push(i);
        cum.push(acc);
      }
    }
    return { idx, cum, total: acc, combos: r.combos };
  });

  const baseUsed = new Uint8Array(52);
  for (const c of heroCards) baseUsed[cardIndex(c)] = 1;
  for (const c of board) baseUsed[cardIndex(c)] = 1;

  const used = new Uint8Array(52);
  const heroSeven: Card[] = [heroCards[0], heroCards[1], ...board];
  const oppSeven: Card[] = [heroCards[0], heroCards[1], ...board];
  const boardNeeded = 5 - board.length;
  const oppHands: Card[][] = ranges.map(() => [heroCards[0], heroCards[1]]);

  let wins = 0;
  let ties = 0;
  let equitySum = 0;
  let valid = 0;

  for (let iter = 0; iter < iterations; iter++) {
    used.set(baseUsed);
    let ok = true;

    for (let o = 0; o < samplers.length; o++) {
      const s = samplers[o];
      let picked = false;
      if (s.total > 0) {
        for (let tries = 0; tries < 24; tries++) {
          const r = Math.random() * s.total;
          let lo = 0;
          let hi = s.cum.length - 1;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (s.cum[mid] < r) lo = mid + 1;
            else hi = mid;
          }
          const combo = s.combos[s.idx[lo]];
          if (!used[combo.i1] && !used[combo.i2]) {
            used[combo.i1] = 1;
            used[combo.i2] = 1;
            oppHands[o][0] = combo.c1;
            oppHands[o][1] = combo.c2;
            picked = true;
            break;
          }
        }
      }
      if (!picked) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;

    // Fill the remaining board
    for (let b = 0; b < boardNeeded; b++) {
      let ci = 0;
      do {
        ci = Math.floor(Math.random() * 52);
      } while (used[ci]);
      used[ci] = 1;
      heroSeven[2 + board.length + b] = DECK_BY_INDEX[ci];
      oppSeven[2 + board.length + b] = DECK_BY_INDEX[ci];
    }

    const heroScore = evaluateHandScoreFast(heroSeven);
    let lost = false;
    let tied = 0;
    for (let o = 0; o < oppHands.length; o++) {
      oppSeven[0] = oppHands[o][0];
      oppSeven[1] = oppHands[o][1];
      const sc = evaluateHandScoreFast(oppSeven);
      if (sc > heroScore) {
        lost = true;
        break;
      }
      if (sc === heroScore) tied++;
    }
    valid++;
    if (!lost) {
      if (tied === 0) {
        wins++;
        equitySum += 1;
      } else {
        ties++;
        equitySum += 1 / (tied + 1);
      }
    }
  }

  const n = Math.max(1, valid);
  return {
    equityPct: Number(((equitySum / n) * 100).toFixed(1)),
    winPct: Number(((wins / n) * 100).toFixed(1)),
    tiePct: Number(((ties / n) * 100).toFixed(1)),
    iterations: valid,
    opponents: ranges.length,
  };
}

/** 13×13 heat-map of a range (average weight per starting-hand class), for the UI. */
export function rangeToMatrix(range: WeightedRange): Array<{ notation: string; w: number }> {
  const sum = new Map<string, number>();
  const count = new Map<string, number>();
  for (let i = 0; i < range.combos.length; i++) {
    const n = range.combos[i].notation;
    sum.set(n, (sum.get(n) ?? 0) + range.weights[i]);
    count.set(n, (count.get(n) ?? 0) + 1);
  }
  const out: Array<{ notation: string; w: number }> = [];
  for (let r = 0; r < 13; r++) {
    for (let c = 0; c < 13; c++) {
      const r1 = MATRIX_RANKS[r];
      const r2 = MATRIX_RANKS[c];
      const notation = r === c ? `${r1}${r2}` : r < c ? `${r1}${r2}s` : `${r2}${r1}o`;
      const w = (sum.get(notation) ?? 0) / Math.max(1, COMBOS_PER_NOTATION(notation));
      out.push({ notation, w: Number(Math.min(1, w).toFixed(2)) });
    }
  }
  return out;
}

/** Postflop seat order helper: true if `seatIndex` acts last among live, non-all-in players. */
export function isInPosition(state: GameState, seatIndex: number): boolean {
  const n = state.seats.length;
  const order = (idx: number) => (idx - state.dealerSeatIndex - 1 + n) % n;
  const live = state.seats.filter((s) => !s.sittingOut && !s.folded && !s.allIn);
  const me = order(seatIndex);
  return live.every((s) => s.seatIndex === seatIndex || order(s.seatIndex) < me);
}
