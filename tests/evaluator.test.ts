import assert from 'node:assert/strict';
import test from 'node:test';
import { createDeck, parseCard, shuffleDeck } from '../src/engine/deck.ts';
import { evaluateHand, evaluateHandScoreFast } from '../src/engine/evaluator.ts';

const cards = (list: string[]) => list.map(parseCard);

test('evaluates all 9 hand categories in strict ascending rank order', () => {
  const hands = [
    evaluateHand(cards(['As', 'Kd', '9c', '6h', '3s', '2d', '7c'])), // High card
    evaluateHand(cards(['As', 'Ad', '9c', '6h', '3s', '2d', '7c'])), // One pair
    evaluateHand(cards(['As', 'Ad', '9c', '9h', '3s', '2d', '7c'])), // Two pair
    evaluateHand(cards(['As', 'Ad', 'Ac', '9h', '3s', '2d', '7c'])), // Trips
    evaluateHand(cards(['As', '2d', '3c', '4h', '5s', 'Kd', '9c'])), // Wheel straight (5-high)
    evaluateHand(cards(['6s', '2d', '3c', '4h', '5s', 'Kd', '9c'])), // 6-high straight
    evaluateHand(cards(['As', 'Qs', '9s', '5s', '2s', 'Kd', 'Kc'])), // Flush
    evaluateHand(cards(['Ks', 'Kd', 'Kc', 'Qs', 'Qd', 'Qc', '2s'])), // Full House (K full of Q from two trips)
    evaluateHand(cards(['8s', '8d', '8c', '8h', 'As', 'Kd', '2c'])), // Quads
    evaluateHand(cards(['As', '2s', '3s', '4s', '5s', 'Kd', 'Qc'])), // Steel wheel SF
    evaluateHand(cards(['As', 'Ks', 'Qs', 'Js', 'Ts', '2d', '3c'])), // Royal Flush
  ];

  for (let i = 0; i < hands.length - 1; i++) {
    assert.ok(
      hands[i].score < hands[i + 1].score,
      `Expected ${hands[i].descriptionEn} (${hands[i].score}) < ${hands[i + 1].descriptionEn} (${hands[i + 1].score})`,
    );
  }
  assert.equal(hands[hands.length - 1].categoryNameEn, 'Royal Flush');
  assert.equal(hands[7].descriptionEn, 'Full House, Ks full of Qs');
});

test('two pair correctly uses third higher pair card as kicker', () => {
  // Board + hand has three pairs: QQ, 88, 55 + 2 -> best 5 is Q Q 8 8 5 (NOT 2!)
  const h1 = evaluateHand(cards(['Qs', 'Qd', '8c', '8h', '5s', '5d', '2c']));
  const h2 = evaluateHand(cards(['Qs', 'Qd', '8c', '8h', '4s', '3d', '2c']));
  assert.equal(h1.category, 2);
  assert.ok(h1.score > h2.score);
  assert.equal(h1.score, evaluateHandScoreFast(cards(['Qs', 'Qd', '8c', '8h', '5s', '5d', '2c'])));
});

test('evaluateHandScoreFast matches evaluateHand().score across 300 random 7-card hands', () => {
  for (let i = 0; i < 300; i++) {
    const seven = shuffleDeck(createDeck()).slice(0, 7);
    const full = evaluateHand(seven);
    const fast = evaluateHandScoreFast(seven);
    assert.equal(fast, full.score, `Mismatch on cards ${seven.map((c) => c.code).join(' ')}`);
  }
});
