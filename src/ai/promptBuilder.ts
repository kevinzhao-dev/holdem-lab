import { analyzeDecision } from '../analytics/decisionEngine.ts';
import { detectDrawsAndOuts, estimateEquityMonteCarlo } from '../analytics/equity.ts';
import { analyzeBoardTexture } from '../analytics/texture.ts';
import { formatCardPretty } from '../engine/deck.ts';
import { evaluateHand } from '../engine/evaluator.ts';
import { formatHUDMetrics, getLegalActions } from '../engine/game.ts';
import type { GameState, HandSummary, SeatHUDStats } from '../engine/types.ts';
import { PERSONAS } from './personas.ts';

/**
 * Strict JSON Schema enforced on paid CLI harnesses (`agy --json-schema`,
 * `claude --json-schema`, `codex --output-schema`).
 */
export const POKER_DECISION_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['action', 'amount', 'reasoning', 'tableTalk'],
  properties: {
    action: {
      type: 'string',
      enum: ['fold', 'check', 'call', 'bet', 'raise', 'all-in'],
      description: 'The exact legal poker action to perform.',
    },
    amount: {
      type: 'number',
      description:
        'For bet or raise: TOTAL street bet amount (must be between minBetOrRaiseTo and maxBetOrRaiseTo). For fold/check/call/all-in: 0.',
    },
    reasoning: {
      type: 'string',
      description:
        'Concise strategic reasoning in Traditional Chinese (1-2 sentences) referencing position, range, pot odds, or board texture.',
    },
    tableTalk: {
      type: 'string',
      description:
        'Optional short realistic table talk in Traditional Chinese (empty string if silent).',
    },
  },
} as const;

export const COACH_REVIEW_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['headline', 'overallGrade', 'keyMistakes', 'whatYouDidWell', 'actionableDrill'],
  properties: {
    headline: { type: 'string', description: 'One-sentence Traditional Chinese summary of the hand.' },
    overallGrade: { type: 'string', enum: ['S', 'A', 'B', 'C', 'D'] },
    keyMistakes: {
      type: 'array',
      items: { type: 'string' },
      description: 'Specific strategic leaks or EV losses in Traditional Chinese.',
    },
    whatYouDidWell: {
      type: 'array',
      items: { type: 'string' },
      description: 'Good decisions made by Hero in Traditional Chinese.',
    },
    actionableDrill: {
      type: 'string',
      description: 'Concrete tip to apply at real human poker tables in Traditional Chinese.',
    },
  },
} as const;

/**
 * Builds a STRICTLY INFORMATION-HIDDEN poker decision prompt for `seatIndex`.
 * SECURITY GUARANTEE: Never includes any other seat's hole cards or remaining deck!
 */
export function buildAgentDecisionPrompt(state: GameState, seatIndex: number): string {
  const seat = state.seats[seatIndex];
  const persona = PERSONAS[seat.aiConfig?.persona ?? 'gto-pro'];
  const legal = getLegalActions(state, seatIndex);

  const activeOpps = Math.max(
    1,
    state.seats.filter((s) => s.seatIndex !== seatIndex && !s.sittingOut && !s.folded).length,
  );
  // Range-aware math from PUBLIC information only (positions + betting lines), never other hole cards.
  const analysis = analyzeDecision(state, seatIndex, { iterations: 500 });
  const eq = analysis?.equity ?? estimateEquityMonteCarlo(seat.holeCards, state.board, activeOpps, 350);
  const rangeLines = analysis
    ? analysis.villains.map((v) => `- ${v.position} ${v.name}: line "${v.lineZh}" → est. range ≈ ${v.widthPct}% of hands`).join('\n')
    : '';
  const evLines = analysis
    ? analysis.options
        .map((o) => `- ${o.action}${o.amount ? ` ${o.amount}` : ''}: EV ≈ ${o.evBb >= 0 ? '+' : ''}${o.evBb} BB${o.foldEqPct !== undefined ? ` (fold-equity ${o.foldEqPct}%, equity when called ${o.eqWhenCalledPct}%)` : ''}`)
        .join('\n')
    : '';
  const evalNow =
    state.board.length >= 3 ? evaluateHand([...seat.holeCards, ...state.board]) : null;
  const outs = detectDrawsAndOuts(seat.holeCards, state.board);
  const texture = analyzeBoardTexture(state.board);
  const potOddsPct =
    legal.toCall > 0 ? Number(((legal.toCall / (state.pot + legal.toCall)) * 100).toFixed(1)) : 0;

  // Build public-only table view (NEVER expose other seats' hole cards!)
  const publicSeats = state.seats
    .filter((s) => !s.sittingOut)
    .map((s) => {
      const m = formatHUDMetrics(s.hud);
      const status = s.folded ? 'FOLDED' : s.allIn ? 'ALL-IN' : 'ACTIVE';
      return `- Seat ${s.seatIndex} (${s.position}) ${s.name}${s.seatIndex === seatIndex ? ' [YOU]' : ''}: Stack=${s.chips}, StreetBet=${s.streetBet}, Status=${status}, HUD(Hands=${m.handsPlayed}, VPIP=${m.vpip}%, PFR=${m.pfr}%, 3B=${m.threeBet}%, AF=${m.af})`;
    })
    .join('\n');

  const recentActions =
    state.actions.length === 0
      ? '(none yet)'
      : state.actions
          .map(
            (a) =>
              `[${a.street.toUpperCase()}] ${a.position} (${a.playerName}): ${a.type.toUpperCase()}${a.totalStreetBet > 0 ? ` to ${a.totalStreetBet}` : ''} (Pot=${a.potAfter})`,
          )
          .join('\n');

  const legalList: string[] = [];
  if (legal.canFold) legalList.push('fold');
  if (legal.canCheck) legalList.push('check');
  if (legal.canCall) legalList.push(`call (${legal.callAmount})`);
  if (legal.canBet)
    legalList.push(`bet (amount: ${legal.minBetOrRaiseTo}..${legal.maxBetOrRaiseTo})`);
  if (legal.canRaise)
    legalList.push(`raise (total street bet amount: ${legal.minBetOrRaiseTo}..${legal.maxBetOrRaiseTo})`);
  if (legal.canBet || legal.canRaise) legalList.push(`all-in (${legal.maxBetOrRaiseTo})`);

  return [
    `You are playing No-Limit Texas Hold'em as "${seat.name}".`,
    `Persona: ${persona.nameZh} — ${persona.llmSystemGuidance}`,
    `Respond ONLY with valid JSON matching the required schema. No markdown, no extra text.`,
    '',
    `=== PRIVATE HAND (ONLY YOU SEE THIS) ===`,
    `Hole Cards: ${seat.holeCards.map(formatCardPretty).join(' ')} (${seat.holeCards.map((c) => c.code).join(' ')})`,
    `Position: ${seat.position} | Your Stack: ${seat.chips} | Your Street Bet: ${seat.streetBet}`,
    `Current Made Hand: ${evalNow ? evalNow.descriptionEn : 'Preflop'}`,
    `Estimated Equity vs opponents' estimated ranges: ${eq.equityPct}% | Pot Odds to Call: ${potOddsPct}%`,
    outs.estimatedOuts > 0 ? `Draws: ${outs.draws.map((d) => `${d.labelEn} (${d.outs} outs)`).join(', ')}` : 'Draws: None',
    '',
    `=== PUBLIC TABLE STATE ===`,
    `Mode: ${state.config.mode} | Blinds: ${state.config.smallBlind}/${state.config.bigBlind}${state.config.ante ? ` (Ante ${state.config.ante})` : ''}`,
    `Street: ${state.street.toUpperCase()} | Board: ${state.board.length ? state.board.map(formatCardPretty).join(' ') : '(Preflop)'}`,
    texture ? `Board Texture: ${texture.wetnessLabelZh} (${texture.tags.join(', ')})` : '',
    `Total Pot: ${state.pot} | Current Bet to Match: ${state.currentBet} | Amount to Call: ${legal.toCall}`,
    '',
    `=== PLAYERS ===`,
    publicSeats,
    '',
    `=== ACTION HISTORY ===`,
    recentActions,
    '',
    rangeLines ? `=== OPPONENT RANGE ESTIMATES (from public actions) ===\n${rangeLines}` : '',
    evLines
      ? `=== MATH ENGINE EV ESTIMATES (advisory; adjust for your persona and reads) ===\n${evLines}`
      : '',
    '',
    `=== LEGAL ACTIONS (YOU MUST CHOOSE ONE OF THESE) ===`,
    legalList.join(' | '),
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Builds a comprehensive post-hand coaching prompt for the AI Coach (agy / claude / codex).
 * Here full showdown/hand history IS allowed because the hand is already finished!
 */
export function buildDeepCoachPrompt(summary: HandSummary, heroHud: SeatHUDStats): string {
  const m = formatHUDMetrics(heroHud);
  const seatsInfo = summary.seats
    .map(
      (s) =>
        `- ${s.position} ${s.name}${s.isHuman ? ' [HERO]' : ''}: Cards=${s.holeCards.map(formatCardPretty).join(' ')}, Committed=${s.totalCommitted}, Won=${s.wonAmount}${s.handEval ? `, Hand=${s.handEval.descriptionEn}` : s.folded ? ' (Folded)' : ''}`,
    )
    .join('\n');

  const actionsInfo = summary.actions
    .map(
      (a) =>
        `[${a.street.toUpperCase()}] ${a.position} ${a.playerName}: ${a.type.toUpperCase()}${a.totalStreetBet ? ` to ${a.totalStreetBet}` : ''} (Pot=${a.potAfter})`,
    )
    .join('\n');

  const auditInfo =
    summary.heroAudits.length > 0
      ? summary.heroAudits
          .map(
            (au) =>
              `- [${au.street.toUpperCase()}] Hero=${au.heroAction.toUpperCase()} vs GTO=${au.recommendedAction.toUpperCase()} | Eq=${au.equityPct}% | PotOdds=${au.potOddsPct}% | EV Loss=${au.evLossBb} BB (${au.grade})`,
          )
          .join('\n')
      : '(Hero did not face a graded decision)';

  return [
    `You are a world-class No-Limit Texas Hold'em coach teaching a beginner-to-intermediate player in Traditional Chinese (keep English poker terms like BTN, CO, 3-Bet, C-Bet, Equity, EV, Pot Odds, SPR, MDF).`,
    `Analyze Hand #${summary.handNumber} objectively and scientifically so Hero can improve for real human poker games.`,
    `Respond ONLY with valid JSON matching the required schema.`,
    '',
    `Blinds: ${summary.smallBlind}/${summary.bigBlind} | Board: ${summary.board.length ? summary.board.map(formatCardPretty).join(' ') : '(Ended Preflop)'}`,
    `Hero Net Result: ${summary.heroNetChips >= 0 ? '+' : ''}${summary.heroNetChips} chips (${summary.heroNetBb >= 0 ? '+' : ''}${summary.heroNetBb} BB) | Total Estimated EV Loss: ${summary.totalEvLossBb} BB`,
    `Hero Session HUD: Hands=${m.handsPlayed}, VPIP=${m.vpip}%, PFR=${m.pfr}%, 3-Bet=${m.threeBet}%, AF=${m.af}, BB/100=${m.bbPer100}`,
    '',
    `=== SEATS ===`,
    seatsInfo,
    '',
    `=== ACTION LOG ===`,
    actionsInfo,
    '',
    `=== QUANTITATIVE ENGINE AUDITS ===`,
    auditInfo,
  ].join('\n');
}
