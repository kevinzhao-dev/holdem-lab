import { randomInt } from 'node:crypto';
import type { Card, Rank, Suit } from './types.ts';

export const SUITS: readonly Suit[] = ['s', 'h', 'd', 'c'];
export const RANKS: readonly Rank[] = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];

const RANK_TO_CHAR: Record<Rank, string> = {
  2: '2',
  3: '3',
  4: '4',
  5: '5',
  6: '6',
  7: '7',
  8: '8',
  9: '9',
  10: 'T',
  11: 'J',
  12: 'Q',
  13: 'K',
  14: 'A',
};

const CHAR_TO_RANK: Record<string, Rank> = {
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
  T: 10,
  t: 10,
  J: 11,
  j: 11,
  Q: 12,
  q: 12,
  K: 13,
  k: 13,
  A: 14,
  a: 14,
};

export const SUIT_SYMBOL: Record<Suit, string> = {
  s: '♠',
  h: '♥',
  d: '♦',
  c: '♣',
};

export function rankToChar(rank: Rank): string {
  return RANK_TO_CHAR[rank];
}

export function rankToNameZh(rank: Rank): string {
  if (rank === 14) return 'A';
  if (rank === 13) return 'K';
  if (rank === 12) return 'Q';
  if (rank === 11) return 'J';
  return String(rank);
}

export function makeCard(rank: Rank, suit: Suit): Card {
  return { rank, suit, code: `${RANK_TO_CHAR[rank]}${suit}` };
}

export function parseCard(code: string): Card {
  const trimmed = code.trim();
  if (trimmed.length !== 2) {
    throw new Error(`Invalid card code: "${code}"`);
  }
  const rank = CHAR_TO_RANK[trimmed[0]];
  const suit = trimmed[1].toLowerCase() as Suit;
  if (!rank || !SUITS.includes(suit)) {
    throw new Error(`Invalid card code: "${code}"`);
  }
  return makeCard(rank, suit);
}

export function createDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push(makeCard(rank, suit));
    }
  }
  return deck;
}

/**
 * Cryptographically unbiased Fisher-Yates shuffle.
 */
export function shuffleDeck(cards: Card[] = createDeck()): Card[] {
  const copy = [...cards];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

export function formatCardPretty(card: Card): string {
  return `${rankToChar(card.rank)}${SUIT_SYMBOL[card.suit]}`;
}

/**
 * Canonical 169 starting hand notation, e.g. "AKs", "QJo", "77".
 */
export function toStartingHandNotation(c1: Card, c2: Card): string {
  const high = c1.rank >= c2.rank ? c1 : c2;
  const low = c1.rank >= c2.rank ? c2 : c1;
  const r1 = rankToChar(high.rank);
  const r2 = rankToChar(low.rank);
  if (high.rank === low.rank) return `${r1}${r2}`;
  return `${r1}${r2}${high.suit === low.suit ? 's' : 'o'}`;
}
