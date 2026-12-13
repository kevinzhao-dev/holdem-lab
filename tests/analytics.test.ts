import assert from 'node:assert/strict';
import test from 'node:test';
import { auditHeroDecision, computeLiveCoachSnapshot, diagnoseHeroLeaks } from '../src/analytics/coach.ts';
import { detectDrawsAndOuts, estimateEquityMonteCarlo } from '../src/analytics/equity.ts';
import { buildRangeMatrix, getPreflopHandStrength } from '../src/analytics/ranges.ts';
import { TRAINING_SCENARIOS } from '../src/analytics/scenarios.ts';
import { analyzeBoardTexture } from '../src/analytics/texture.ts';
import { parseCard } from '../src/engine/deck.ts';
import { createEmptyHUD, createInitialGameState, startScenarioHand } from '../src/engine/game.ts';

const cards = (list: string[]) => list.map(parseCard);

test('Monte Carlo equity sanity checks (AA preflop, 72o preflop, River nuts)', () => {
  const aaEq = estimateEquityMonteCarlo(cards(['As', 'Ah']), [], 1, 1200);
  assert.ok(aaEq.equityPct > 78 && aaEq.equityPct < 92, `Expected AA equity ~85%, got ${aaEq.equityPct}%`);

  const trashEq = estimateEquityMonteCarlo(cards(['7s', '2d']), [], 1, 1200);
  assert.ok(trashEq.equityPct < 45, `Expected 72o equity <45%, got ${trashEq.equityPct}%`);

  const royalOnRiver = estimateEquityMonteCarlo(
    cards(['As', 'Ks']),
    cards(['Qs', 'Js', 'Ts', '2d', '3c']),
    2,
    400,
  );
  assert.equal(royalOnRiver.equityPct, 100);
});

test('Outs & Draws detector identifies Flush Draw, OESD, and 15-Out Combo Draw', () => {
  const flushDraw = detectDrawsAndOuts(cards(['Ah', '9h']), cards(['Kh', '7h', '2c']));
  assert.ok(flushDraw.estimatedOuts >= 9);
  assert.ok(flushDraw.draws.some((d) => d.labelEn === 'Flush Draw'));

  const comboDraw = detectDrawsAndOuts(cards(['Js', 'Ts']), cards(['Qs', '9s', '3d', '4c']));
  assert.equal(comboDraw.estimatedOuts, 15);
  assert.equal(comboDraw.ruleOf2And4Pct, 30); // Turn -> 1 card to come: 15 * 2 = 30%
});

test('13x13 GTO range matrix has 169 cells and BTN opens wider than UTG', () => {
  const utg = buildRangeMatrix('UTG', 1);
  const btn = buildRangeMatrix('BTN', 1);
  assert.equal(utg.cells.length, 169);
  assert.equal(btn.cells.length, 169);
  assert.ok(btn.openPct > utg.openPct * 2, `BTN (${btn.openPct}%) should be much wider than UTG (${utg.openPct}%)`);
  assert.equal(utg.cells.find((c) => c.notation === 'AA')?.bucket, 'raise');
  assert.equal(getPreflopHandStrength(parseCard('As'), parseCard('Ah')).tier, 'S');
});

test('Board texture distinguishes Dry vs Wet boards accurately', () => {
  const dry = analyzeBoardTexture(cards(['Kc', '7s', '2d']));
  const wet = analyzeBoardTexture(cards(['9s', '8s', '7s']));
  assert.equal(dry?.wetness, 'dry');
  assert.equal(wet?.wetness, 'wet');
});

test('Scenario coaching snapshot & EV audit work on curated training drills', () => {
  const state = createInitialGameState('cash-6max');
  startScenarioHand(state, TRAINING_SCENARIOS[1].setup); // Ah9h nut flush draw facing 40 into 80

  const snap = computeLiveCoachSnapshot(state, 0, 600);
  assert.ok(snap);
  assert.equal(snap.potOddsPct, 24.2); // 40 / (125 + 40) = 24.24% (includes SB dead 5)
  assert.ok(snap.outs.estimatedOuts >= 9);

  const auditFold = auditHeroDecision(state, 0, 'fold');
  assert.ok(auditFold);
  assert.ok(auditFold.evLossBb > 0, 'Folding a nut flush draw getting 25% pot odds should lose EV');

  const leakyHud = createEmptyHUD();
  leakyHud.handsPlayed = 20;
  leakyHud.vpipHands = 12; // 60% VPIP!
  leakyHud.pfrHands = 2;   // 10% PFR -> huge limp gap!
  const leaks = diagnoseHeroLeaks(leakyHud);
  assert.ok(leaks.some((l) => l.status === 'leak'));
});
