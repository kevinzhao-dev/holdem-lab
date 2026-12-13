import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeDecision, classifyMadeHand, impliedOddsChips } from '../src/analytics/decisionEngine.ts';
import { estimateEquityMonteCarlo } from '../src/analytics/equity.ts';
import { equityVsRanges, inferSeatRange } from '../src/analytics/rangeModel.ts';
import { parseCard } from '../src/engine/deck.ts';
import { applyAction, createInitialGameState, startNewHand } from '../src/engine/game.ts';
import { resolvePots } from '../src/engine/pots.ts';
import { GameSessionManager } from '../src/server/sessionStore.ts';

const cards = (list: string[]) => list.map(parseCard);

/** 6-max, button on seat 0 → seat 3 is UTG and acts first preflop. */
function sixMaxHand() {
  const state = createInitialGameState('cash-6max');
  startNewHand(state, 0);
  return state;
}

test('Range model: a UTG open is a narrow range, and a 3-bet narrows it further', () => {
  const state = sixMaxHand();
  const bb = state.config.bigBlind;
  assert.equal(state.seats[3].position, 'UTG');
  assert.equal(state.actingSeatIndex, 3);

  applyAction(state, 3, 'raise', 3 * bb); // UTG opens
  const utg = inferSeatRange(state, 3, []);
  assert.ok(utg.widthPct > 6 && utg.widthPct < 25, `UTG open width ${utg.widthPct}%`);

  applyAction(state, 4, 'raise', 9 * bb); // HJ 3-bets
  const hj = inferSeatRange(state, 4, []);
  assert.ok(hj.widthPct < utg.widthPct, `3-bet (${hj.widthPct}%) should be tighter than the UTG open (${utg.widthPct}%)`);

  // Folded/unknown seats fall back to a non-empty range
  assert.ok(inferSeatRange(state, 1, []).range.combos.length > 0);
});

test('Range model: equity vs a tight range is lower than vs random for marginal hands', () => {
  const state = sixMaxHand();
  applyAction(state, 3, 'raise', 3 * state.config.bigBlind);
  const hero = cards(['Kd', '9c']);
  const utg = inferSeatRange(state, 3, hero);
  const vsRange = equityVsRanges(hero, [], [utg.range], 2500).equityPct;
  const vsRandom = estimateEquityMonteCarlo(hero, [], 1, 2500).equityPct;
  assert.ok(vsRange + 8 < vsRandom, `K9o vs UTG range ${vsRange}% should be well below vs random ${vsRandom}%`);

  const aces = cards(['As', 'Ah']);
  const aaVsRange = equityVsRanges(aces, [], [inferSeatRange(state, 3, aces).range], 2000).equityPct;
  assert.ok(aaVsRange > 75, `AA vs UTG range ${aaVsRange}%`);
});

test('Made-hand classifier is relative to the board', () => {
  assert.equal(classifyMadeHand(cards(['Ah', 'Kd']), cards(['Ks', '7c', '2d'])).tier, 'strong'); // TPTK
  assert.equal(classifyMadeHand(cards(['7h', '7d']), cards(['Ks', '7c', '2d'])).tier, 'monster'); // set
  assert.equal(classifyMadeHand(cards(['Qh', 'Jd']), cards(['8s', '7c', '2d'])).tier, 'air');
  // Board pair is not hero's hand
  assert.notEqual(classifyMadeHand(cards(['Qh', 'Jd']), cards(['8s', '8c', '2d'])).tier, 'strong');
  assert.match(classifyMadeHand(cards(['Ah', '7d']), cards(['Ks', '7c', '2d'])).labelZh, /第二對/);
  assert.match(classifyMadeHand(cards(['Ah', '2h']), cards(['Ks', '7c', '2d'])).labelZh, /底對/);
});

test('Implied odds only apply to real draws on flop/turn', () => {
  const state = sixMaxHand();
  const hero = state.seats[0];
  hero.holeCards = cards(['Ah', '5h']);
  state.board = cards(['Kh', '9h', '2c']);
  state.street = 'flop';
  state.pot = 100;
  const nutDraw = impliedOddsChips(state, 0, 50);
  assert.ok(nutDraw > 0, 'nut flush draw should get implied odds');

  hero.holeCards = cards(['6h', '5h']);
  const weakerDraw = impliedOddsChips(state, 0, 50);
  assert.ok(weakerDraw > 0 && weakerDraw < nutDraw, 'non-nut draw should get less than the nut draw');

  hero.holeCards = cards(['Ac', '4d']);
  assert.equal(impliedOddsChips(state, 0, 50), 0, 'an overcard alone gets no implied odds');

  hero.holeCards = cards(['Ah', '5h']);
  state.board = cards(['Kh', '9h', '2c', '3d', '8s']);
  state.street = 'river';
  assert.equal(impliedOddsChips(state, 0, 50), 0, 'no implied odds on the river');
});

test('Decision engine: fold is the 0 EV baseline, and the call EV matches pot odds on the river', () => {
  const state = createInitialGameState('heads-up');
  startNewHand(state, 0);
  const bb = state.config.bigBlind;
  applyAction(state, 0, 'call');
  applyAction(state, 1, 'check');
  applyAction(state, 1, 'check');
  applyAction(state, 0, 'check');
  applyAction(state, 1, 'check');
  applyAction(state, 0, 'check');
  assert.equal(state.street, 'river');
  // Hero (seat 0, BTN) holds the nuts; villain bets into them.
  state.seats[0].holeCards = cards(['As', 'Ks']);
  state.seats[1].holeCards = cards(['2c', '3d']);
  state.board = cards(['Qs', 'Js', 'Ts', '7d', '4h']);
  applyAction(state, 1, 'bet', 2 * bb);
  const a = analyzeDecision(state, 0, { iterations: 300 });
  assert.ok(a);
  const fold = a.options.find((o) => o.action === 'fold');
  const call = a.options.find((o) => o.action === 'call');
  assert.ok(fold && call);
  assert.equal(fold.evBb, 0);
  assert.equal(a.equity.equityPct, 100);
  // Pot before the call = 2bb + 2bb bet; with 100% equity call EV = pot (in BB) = 4bb
  assert.ok(Math.abs(call.evBb - 4) < 0.05, `call EV ${call.evBb}`);
  assert.notEqual(a.best.action, 'fold');
});

test('Orphaned pot slice (all contributors folded) goes to the best live hand', () => {
  const state = sixMaxHand();
  // Only seats 0 and 1 stay live; everyone else (including the random-carded seat 2) is folded.
  for (const s of state.seats) {
    s.folded = s.seatIndex > 1;
    s.totalCommitted = 0;
  }
  state.seats[0].totalCommitted = 100;
  state.seats[0].holeCards = cards(['As', 'Ah']);
  state.seats[1].totalCommitted = 100;
  state.seats[1].holeCards = cards(['Ks', 'Kh']);
  // Seat 3 put in more than any live player, then folded.
  state.seats[3].totalCommitted = 400;
  const board = cards(['2c', '7d', '9s', 'Jc', '4h']);
  const { awards } = resolvePots(state.seats, board, 0);
  const total = awards.reduce((acc, a) => acc + a.amount, 0);
  assert.equal(total, 600, 'no chips vanish');
  assert.equal(awards.filter((a) => a.seatIndex === 0).reduce((s, a) => s + a.amount, 0), 600);
});

test('Training drills never change the real session (chips, HUD, hand number restored)', () => {
  const mgr = new GameSessionManager('cash-6max');
  mgr.dealNextHand();
  const chipsBefore = mgr.state.seats.map((s) => s.chips);
  const handBefore = mgr.state.handNumber;
  const hudBefore = mgr.state.seats.map((s) => s.hud.handsPlayed);

  mgr.loadScenario('flop-flush-draw-pot-odds');
  assert.equal(mgr.state.activeScenarioId, 'flop-flush-draw-pot-odds');
  mgr.loadScenario('river-bluff-catcher-mdf'); // chaining drills keeps the first backup
  mgr.dealNextHand();

  assert.equal(mgr.state.handNumber, handBefore + 1);
  assert.deepEqual(mgr.state.seats.map((s) => s.hud.handsPlayed), hudBefore, 'drill hands are not counted in the HUD');
  const totalNow = mgr.state.seats.reduce((a, s) => a + s.chips + s.totalCommitted, 0);
  assert.equal(totalNow, chipsBefore.reduce((a, b) => a + b, 0), 'real stacks restored before the next hand');
});

test('Client view shows a single pot (no fake side pots) while nobody is all-in', () => {
  const mgr = new GameSessionManager('cash-6max');
  mgr.dealNextHand();
  const view = mgr.getClientView();
  assert.ok(view.pots.length <= 1, `expected ≤1 pot, got ${view.pots.length}`);
});

test('SNG tracks eliminations, hero placement and blocks dealing when finished', () => {
  const mgr = new GameSessionManager('sng-6max');
  mgr.dealNextHand();
  mgr.state.handActive = false;
  const heroIdx = mgr.getHeroSeatIndex();
  const others = mgr.state.seats.filter((s) => s.seatIndex !== heroIdx);

  // Two villains bust in the same hand
  others[0].chips = 0;
  others[1].chips = 0;
  // @ts-expect-error private method exercised directly in tests
  mgr.recordHandEnd({ handNumber: 1 });
  let t = mgr.getTournamentStatus();
  assert.ok(t);
  assert.equal(t.over, false);
  assert.equal(t.playersLeft, 4);
  assert.deepEqual(t.eliminations.map((e) => e.place).sort(), [5, 6]);

  // Hero busts next → 4th place, tournament over for hero
  mgr.state.seats[heroIdx].chips = 0;
  // @ts-expect-error private method exercised directly in tests
  mgr.recordHandEnd({ handNumber: 2 });
  t = mgr.getTournamentStatus();
  assert.ok(t);
  assert.equal(t.heroPlace, 4);
  assert.equal(t.over, true);
  assert.throws(() => mgr.dealNextHand(), /SNG 已結束/);
});

test('Heads-up uses heads-up ranges: button opens ~80%, BB defends wide', async () => {
  const { HU_RANGES, getPreflopGtoAdvice, buildRangeMatrix } = await import('../src/analytics/ranges.ts');
  const pct = (set: Set<string>) =>
    ([...set].reduce((acc, n) => acc + (n.length === 2 ? 6 : n.endsWith('s') ? 4 : 12), 0) / 1326) * 100;
  assert.ok(Math.abs(pct(HU_RANGES.btnOpen) - 80) < 3, `BTN open ${pct(HU_RANGES.btnOpen)}%`);
  assert.ok(Math.abs(pct(HU_RANGES.bbDefend) - 70) < 3);

  // T4s on the HU button is an open (it is a fold in a 6-max chart)
  const t4s = getPreflopGtoAdvice(parseCard('Th'), parseCard('4h'), 'BTN', 1, 5, true);
  assert.equal(t4s.recommendedAction, 'raise');
  assert.equal(getPreflopGtoAdvice(parseCard('Th'), parseCard('4h'), 'BTN', 1, 5, false).recommendedAction, 'fold');
  // 72o still folds, K7o defends from the BB vs an open
  assert.equal(getPreflopGtoAdvice(parseCard('7h'), parseCard('2c'), 'BTN', 1, 5, true).recommendedAction, 'fold');
  assert.equal(getPreflopGtoAdvice(parseCard('Kh'), parseCard('7c'), 'BB', 2, 15, true).recommendedAction, 'call');
  assert.ok(buildRangeMatrix('BTN', 1, true).openPct > 70);

  // Range model: a HU button open is wide
  const state = createInitialGameState('heads-up');
  startNewHand(state, 0);
  applyAction(state, 0, 'raise', 2.5 * state.config.bigBlind);
  assert.ok(inferSeatRange(state, 0, []).widthPct > 65);
});

test('AI reaction time: inside the range, easy spots fast, hard spots slow', async () => {
  const { decisionDifficulty, normalizeReaction, reactionDelayMs } = await import('../src/ai/thinkTime.ts');
  assert.deepEqual(normalizeReaction(20000, 1000), { minMs: 1000, maxMs: 20000 }, 'swapped bounds are fixed');
  assert.deepEqual(normalizeReaction(-5, 999999), { minMs: 0, maxMs: 60000 }, 'clamped to 0–60s');

  const range = { minMs: 1000, maxMs: 20000 };
  for (const d of [0, 0.3, 0.7, 1]) {
    for (let i = 0; i < 50; i++) {
      const ms = reactionDelayMs(d, range);
      assert.ok(ms >= range.minMs && ms <= range.maxMs, `delay ${ms} outside range`);
    }
  }
  assert.ok(reactionDelayMs(0.05, range, () => 0.5) < reactionDelayMs(0.9, range, () => 0.5));

  // Easy: folding trash preflop when unopened
  const easy = sixMaxHand();
  easy.seats[3].holeCards = cards(['7c', '2d']);
  const dEasy = decisionDifficulty(easy, 3, 'fold');

  // Hard: river, facing a pot-sized bet with a bluff-catcher, call puts most of the stack in
  const hard = createInitialGameState('heads-up');
  startNewHand(hard, 0);
  for (let i = 0; i < 6; i++) {
    const idx = hard.actingSeatIndex!;
    applyAction(hard, idx, hard.street === 'preflop' && idx === 0 ? 'call' : 'check');
  }
  assert.equal(hard.street, 'river');
  hard.seats[0].holeCards = cards(['Jd', 'Tc']);
  hard.seats[1].holeCards = cards(['2c', '3d']);
  hard.board = cards(['Js', '8s', '4h', '9d', '2s']);
  applyAction(hard, 1, 'bet', hard.seats[1].chips);
  const dHard = decisionDifficulty(hard, 0, 'call');
  assert.ok(dEasy < 0.2, `easy difficulty ${dEasy}`);
  assert.ok(dHard > 0.6, `hard difficulty ${dHard}`);
});
