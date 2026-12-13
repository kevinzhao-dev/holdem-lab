import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import test from 'node:test';
import {
  extractStructuredJson,
  probeAllHarnesses,
  sanitizeDecisionToLegal,
} from '../src/ai/harnesses.ts';
import { buildAgentDecisionPrompt } from '../src/ai/promptBuilder.ts';
import { formatCardPretty, parseCard } from '../src/engine/deck.ts';
import { createInitialGameState, startNewHand } from '../src/engine/game.ts';
import { createRequestHandler } from '../src/server/index.ts';

test('SECURITY: buildAgentDecisionPrompt NEVER leaks Hero or other seats hole cards', () => {
  const state = createInitialGameState('cash-6max');
  startNewHand(state, 0);

  // Give distinct deterministic hole cards to Hero (seat 0), seat 1, and seat 2
  state.seats[0].holeCards = [parseCard('As'), parseCard('Ah')];
  state.seats[1].holeCards = [parseCard('Kc'), parseCard('Kd')];
  state.seats[2].holeCards = [parseCard('7c'), parseCard('2s')];

  const promptForSeat1 = buildAgentDecisionPrompt(state, 1);

  // Seat 1 MUST see its own cards
  assert.ok(promptForSeat1.includes('Kc Kd'));
  assert.ok(promptForSeat1.includes(formatCardPretty(parseCard('Kc'))));

  // Seat 1 MUST NOT see Hero's cards or Seat 2's cards!
  assert.ok(!promptForSeat1.includes('As Ah'), 'Leaked Hero hole cards!');
  assert.ok(!promptForSeat1.includes(formatCardPretty(parseCard('As'))), 'Leaked Hero pretty card!');
  assert.ok(!promptForSeat1.includes('7c 2s'), 'Leaked Seat 2 hole cards!');
});

test('extractStructuredJson handles raw JSON, Claude/AGY envelopes, fences, and noisy logs', () => {
  const raw = extractStructuredJson<{ action: string }>('{"action":"call","amount":0,"reasoning":"ok","tableTalk":""}');
  assert.equal(raw?.action, 'call');

  const claudeEnv = extractStructuredJson<{ action: string }>(
    JSON.stringify({ type: 'result', structured_output: { action: 'raise', amount: 30, reasoning: 'value', tableTalk: '' } }),
  );
  assert.equal(claudeEnv?.action, 'raise');

  const fenced = extractStructuredJson<{ action: string }>(
    'Thinking done.\n```json\n{"action":"fold","amount":0,"reasoning":"behind","tableTalk":""}\n```',
  );
  assert.equal(fenced?.action, 'fold');
});

test('sanitizeDecisionToLegal clamps illegal LLM bets/folds into valid poker actions', () => {
  const state = createInitialGameState('heads-up');
  startNewHand(state, 0);
  // Seat 0 is BTN/SB facing 10 BB (can fold, call 5, raise 20..1000)
  const coerced = sanitizeDecisionToLegal(state, 0, {
    action: 'bet', // technically invalid preflop (must be raise), should coerce to raise!
    amount: 999999, // oversized past stack -> must clamp to maxBetOrRaiseTo (1000)
    reasoning: 'test',
  });
  assert.equal(coerced.action, 'raise');
  assert.equal(coerced.amount, 1000);
});

test('probeAllHarnesses discovers local CLI tools cleanly', async () => {
  const list = await probeAllHarnesses();
  assert.equal(list.length, 5);
  assert.ok(list.some((h) => h.provider === 'builtin-gto' && h.installed));
  assert.ok(list.some((h) => h.provider === 'agy'));
  assert.ok(list.some((h) => h.provider === 'claude'));
  assert.ok(list.some((h) => h.provider === 'codex'));
});

test('End-to-end HTTP API & static asset smoke test (in-process)', async () => {
  const handler = createRequestHandler();

  async function dispatch(
    method: string,
    url: string,
    body?: unknown,
  ): Promise<{ status: number; body: string; json: <T>() => T }> {
    const payload = body !== undefined ? JSON.stringify(body) : '';
    const req = Readable.from(payload ? [Buffer.from(payload)] : []) as unknown as IncomingMessage;
    req.method = method;
    req.url = url;

    let status = 200;
    const chunks: Buffer[] = [];
    const res = {
      writeHead(code: number) {
        status = code;
        return this;
      },
      end(chunk?: string | Buffer) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      },
    } as unknown as ServerResponse;

    await handler(req, res);
    const text = Buffer.concat(chunks).toString('utf8');
    return { status, body: text, json: <T>() => JSON.parse(text) as T };
  }

  // 1. Static HTML & JS served cleanly
  const htmlRes = await dispatch('GET', '/');
  assert.equal(htmlRes.status, 200);
  assert.ok(htmlRes.body.includes('HoldemLab'));

  const jsRes = await dispatch('GET', '/js/app.js');
  assert.equal(jsRes.status, 200);
  assert.ok(jsRes.body.includes('runAITurnsLoop'));

  // 2. Load curated scenario -> Hero's turn immediately
  const scenRes = await dispatch('POST', '/api/hand/scenario', {
    scenarioId: 'flop-flush-draw-pot-odds',
  });
  assert.equal(scenRes.status, 200);
  const scenView = scenRes.json<{
    isHeroTurn: boolean;
    coachSnapshot: { potOddsPct: number };
    seats: Array<{ isHuman: boolean; holeCards: unknown[]; cardsHidden: boolean }>;
  }>();
  assert.equal(scenView.isHeroTurn, true);
  assert.equal(scenView.coachSnapshot.potOddsPct, 24.2);

  // Verify AI seat cards are hidden in API response while hand is active!
  const aiSeat2 = scenView.seats[2];
  assert.equal(aiSeat2.holeCards.length, 0);
  assert.equal(aiSeat2.cardsHidden, true);

  // 3. Hero calls -> step AI turns until hand concludes -> verify deep coach review
  const actRes = await dispatch('POST', '/api/hand/action', { action: 'call' });
  assert.equal(actRes.status, 200);

  let stateView = actRes.json<{ state: Record<string, unknown> }>().state;
  let guard = 0;
  while (stateView.handActive && guard < 40) {
    if (stateView.isAiTurn) {
      const r = await dispatch('POST', '/api/hand/step-ai');
      stateView = r.json<{ state: Record<string, unknown> }>().state;
    } else if (stateView.isHeroTurn) {
      const legal = stateView.legalActions as { canCheck: boolean };
      const r = await dispatch('POST', '/api/hand/action', {
        action: legal.canCheck ? 'check' : 'call',
      });
      stateView = r.json<{ state: Record<string, unknown> }>().state;
    }
    guard++;
  }
  assert.equal(stateView.handActive, false);

  // 4. Request builtin coach review on completed hand
  const revRes = await dispatch('POST', '/api/coach/review', { provider: 'builtin-gto' });
  assert.equal(revRes.status, 200);
  const rev = revRes.json<{ overallGrade: string; headline: string }>();
  assert.ok(['S', 'A', 'B', 'C', 'D'].includes(rev.overallGrade));
  assert.ok(rev.headline.length > 0);
});
