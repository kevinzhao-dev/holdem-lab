import assert from 'node:assert/strict';
import test from 'node:test';
import { decideWithGtoBot } from '../src/ai/gtoBot.ts';
import { parseCard } from '../src/engine/deck.ts';
import {
  applyAction,
  createInitialGameState,
  getLegalActions,
  startNewHand,
} from '../src/engine/game.ts';
import { calculatePotSlices, resolvePots } from '../src/engine/pots.ts';

test('Heads-Up rule: Dealer posts SB, acts first preflop and second postflop', () => {
  const state = createInitialGameState('heads-up');
  startNewHand(state, 0);

  assert.equal(state.seats[0].position, 'BTN');
  assert.equal(state.seats[1].position, 'BB');
  assert.equal(state.seats[0].streetBet, state.config.smallBlind);
  assert.equal(state.seats[1].streetBet, state.config.bigBlind);
  assert.equal(state.actingSeatIndex, 0, 'BTN/SB must act first preflop in Heads-Up');

  // BTN calls, BB checks -> Flop: BB must act first postflop!
  applyAction(state, 0, 'call');
  applyAction(state, 1, 'check');
  assert.equal(state.street, 'flop');
  assert.equal(state.board.length, 3);
  assert.equal(state.actingSeatIndex, 1, 'BB must act first postflop in Heads-Up');
});

test('Exact multi-way Main Pot + Side Pot distribution with short-stack all-in', () => {
  const state = createInitialGameState('cash-6max');
  startNewHand(state, 0);

  // Set up deterministic 3-way showdown:
  // Seat 0: committed 100, holds AA (wins main pot!)
  // Seat 1: committed 300, holds KK (wins side pot!)
  // Seat 2: committed 300, holds QQ (loses both)
  // Seats 3..5: folded with 0
  for (const s of state.seats) {
    s.folded = s.seatIndex > 2;
    s.totalCommitted = 0;
  }
  state.seats[0].totalCommitted = 100;
  state.seats[0].holeCards = [parseCard('As'), parseCard('Ah')];
  state.seats[1].totalCommitted = 300;
  state.seats[1].holeCards = [parseCard('Ks'), parseCard('Kh')];
  state.seats[2].totalCommitted = 300;
  state.seats[2].holeCards = [parseCard('Qs'), parseCard('Qh')];

  const board = ['2c', '7d', '9s', 'Jc', '4h'].map(parseCard);
  const pots = calculatePotSlices(state.seats);
  assert.equal(pots.length, 2);
  assert.equal(pots[0].amount, 300); // Main pot: 100 * 3
  assert.deepEqual(pots[0].eligibleSeats, [0, 1, 2]);
  assert.equal(pots[1].amount, 400); // Side pot: 200 * 2
  assert.deepEqual(pots[1].eligibleSeats, [1, 2]);

  const { awards } = resolvePots(state.seats, board, 0);
  const seat0Won = awards.filter((a) => a.seatIndex === 0).reduce((s, a) => s + a.amount, 0);
  const seat1Won = awards.filter((a) => a.seatIndex === 1).reduce((s, a) => s + a.amount, 0);
  const seat2Won = awards.filter((a) => a.seatIndex === 2).reduce((s, a) => s + a.amount, 0);

  assert.equal(seat0Won, 300);
  assert.equal(seat1Won, 400);
  assert.equal(seat2Won, 0);
});

test('Chip conservation invariant across 25 full 6-Max automated AI hands', () => {
  const state = createInitialGameState('sng-6max');
  const initialTotalChips = state.seats.reduce((acc, s) => acc + s.chips, 0);

  for (let h = 0; h < 25; h++) {
    startNewHand(state);
    let safetySteps = 0;
    while (state.handActive && state.actingSeatIndex !== null && safetySteps < 200) {
      const idx = state.actingSeatIndex;
      const legal = getLegalActions(state, idx);
      assert.ok(
        legal.canCheck || legal.canCall || legal.canFold || legal.canBet || legal.canRaise,
        'Acting player must always have at least one legal action',
      );
      const dec = decideWithGtoBot(state, idx);
      applyAction(state, idx, dec.action, dec.amount);
      safetySteps++;
    }
    assert.equal(state.handActive, false, `Hand #${h + 1} did not terminate cleanly`);
    const currentTotalChips = state.seats.reduce((acc, s) => acc + s.chips, 0);
    assert.equal(
      currentTotalChips,
      initialTotalChips,
      `Chips were created or lost on hand #${h + 1}!`,
    );
  }
});
