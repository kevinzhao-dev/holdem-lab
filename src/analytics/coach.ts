import { evaluateHand } from '../engine/evaluator.ts';
import { formatHUDMetrics, getLegalActions } from '../engine/game.ts';
import type {
  ActionType,
  DecisionAudit,
  GameState,
  HandEvalResult,
  PlayerSeat,
  Position,
  SeatHUDStats,
} from '../engine/types.ts';
import {
  analyzeDecision,
  classifyMadeHand,
  type ActionOption,
  type DecisionAnalysis,
  type MadeHandClass,
  type VillainSummary,
} from './decisionEngine.ts';
import { detectDrawsAndOuts, estimateEquityMonteCarlo, type OutsAnalysis } from './equity.ts';
import { buildRangeMatrix, getPreflopGtoAdvice, getPreflopHandStrength, type RangeCell } from './ranges.ts';
import { analyzeBoardTexture, type BoardTextureAnalysis } from './texture.ts';

export interface LiveCoachSnapshot {
  street: GameState['street'];
  position: PlayerSeat['position'];
  startingHand: {
    notation: string;
    score: number;
    tier: 'S' | 'A' | 'B' | 'C' | 'D';
    tierLabelZh: string;
  } | null;
  currentHandEval: HandEvalResult | null;
  madeHand: MadeHandClass | null;
  /** Equity versus the opponents' ESTIMATED RANGES (public-information inference) */
  equity: { equityPct: number; winPct: number; tiePct: number; iterations: number; opponents: number };
  /** Equity versus random hands — shown only as a teaching contrast */
  equityVsRandomPct: number;
  outs: OutsAnalysis;
  boardTexture: BoardTextureAnalysis | null;
  potOddsPct: number;
  mdfPct: number;
  spr: number;
  evCallBb: number;
  evFoldBb: number;
  recommendedAction: ActionType;
  recommendedSizing?: number;
  /** 'clear' = one action is clearly best, 'close' = small edge, 'mixed' = several actions ≈ equal EV */
  verdict: 'clear' | 'close' | 'mixed';
  confidencePct: number;
  mixedActions: ActionType[];
  summaryZh: string;
  /** Step-by-step reasoning bullets for learners */
  whyZh: string[];
  conceptTags: string[];
  options: ActionOption[];
  villains: VillainSummary[];
  primaryVillain: DecisionAnalysis['primaryVillain'];
  inPosition: boolean;
  rangeMatrix: {
    position: PlayerSeat['position'];
    cells: RangeCell[];
    openPct: number;
  };
}

const snapshotCache = new Map<string, LiveCoachSnapshot>();

function snapshotKey(state: GameState, heroSeatIndex: number): string {
  return [
    state.sessionId,
    state.handNumber,
    state.activeScenarioId ?? '',
    state.street,
    state.board.length,
    state.actions.length,
    state.actingSeatIndex ?? 'x',
    heroSeatIndex,
  ].join('|');
}

const ACTION_ZH: Record<ActionType, string> = {
  fold: '棄牌',
  check: '過牌',
  call: '跟注',
  bet: '下注',
  raise: '加注',
  'all-in': '全下',
};

export function actionZh(a: ActionType): string {
  return ACTION_ZH[a] ?? a;
}

function preflopOpener(state: GameState): Position | undefined {
  const firstRaise = state.actions.find(
    (a) => a.street === 'preflop' && (a.type === 'raise' || a.type === 'all-in' || a.type === 'bet'),
  );
  return firstRaise?.position;
}

/**
 * Computes comprehensive scientific poker analytics & recommendation for the human Hero.
 * Results are cached per decision point, because the UI polls state frequently.
 */
export function computeLiveCoachSnapshot(
  state: GameState,
  heroSeatIndex: number,
  mcIterations = 900,
): LiveCoachSnapshot | null {
  const hero = state.seats[heroSeatIndex];
  if (!hero || hero.holeCards.length < 2) return null;

  const key = snapshotKey(state, heroSeatIndex);
  const cached = snapshotCache.get(key);
  if (cached) return cached;

  const legal = getLegalActions(state, heroSeatIndex);
  const bb = Math.max(1, state.config.bigBlind);
  const isHeroTurn = state.actingSeatIndex === heroSeatIndex && state.handActive;

  const startingHand = getPreflopHandStrength(hero.holeCards[0], hero.holeCards[1]);
  const currentHandEval = state.board.length >= 3 ? evaluateHand([...hero.holeCards, ...state.board]) : null;
  const madeHand = state.board.length >= 3 ? classifyMadeHand(hero.holeCards, state.board) : null;
  const outs = detectDrawsAndOuts(hero.holeCards, state.board);
  const boardTexture = analyzeBoardTexture(state.board);

  const analysis = analyzeDecision(state, heroSeatIndex, { iterations: mcIterations });
  const liveOpps = state.seats.filter((s) => s.seatIndex !== heroSeatIndex && !s.sittingOut && !s.folded).length;
  const equityVsRandomPct = estimateEquityMonteCarlo(hero.holeCards, state.board, Math.max(1, liveOpps), 400).equityPct;
  const equity = analysis?.equity ?? {
    equityPct: equityVsRandomPct,
    winPct: 0,
    tiePct: 0,
    iterations: 400,
    opponents: Math.max(1, liveOpps),
  };
  const eq = equity.equityPct / 100;

  const effectiveStack = Math.min(
    hero.chips,
    Math.max(
      1,
      ...state.seats.filter((s) => s.seatIndex !== heroSeatIndex && !s.sittingOut && !s.folded).map((s) => s.chips),
    ),
  );
  const spr = state.pot > 0 ? Number((effectiveStack / state.pot).toFixed(2)) : 0;
  const toCall = legal.toCall;
  const potOddsPct = toCall > 0 ? Number(((toCall / (state.pot + toCall)) * 100).toFixed(1)) : 0;
  const potBeforeBet = Math.max(1, state.pot - toCall);
  const mdfPct = toCall > 0 ? Number(((potBeforeBet / (potBeforeBet + toCall)) * 100).toFixed(1)) : 100;
  // Correct direct EV of calling: win the current pot (incl. villain's bet), lose the call.
  const evCallBb = toCall > 0 ? Number(((eq * (state.pot + toCall) - toCall) / bb).toFixed(2)) : 0;

  const isHeadsUp = state.seats.filter((s) => !s.sittingOut).length === 2;
  const rangeMatrix = buildRangeMatrix(
    isHeadsUp ? (hero.position === 'BTN' || hero.position === 'SB' ? 'BTN' : 'BB') : hero.position,
    Math.max(1, state.streetRaiseCount),
    isHeadsUp,
  );
  const conceptTags: string[] = [];
  const whyZh: string[] = [];
  const options = analysis?.options ?? [];

  let recommendedAction: ActionType = legal.canCheck ? 'check' : 'fold';
  let recommendedSizing: number | undefined;
  let verdict: LiveCoachSnapshot['verdict'] = 'clear';
  let mixedActions: ActionType[] = analysis?.mixedActions ?? [];
  let summaryZh = '';

  if (state.street === 'preflop') {
    const opener = preflopOpener(state);
    const pre = getPreflopGtoAdvice(
      hero.holeCards[0],
      hero.holeCards[1],
      hero.position,
      state.streetRaiseCount,
      toCall,
      isHeadsUp,
      opener,
    );
    conceptTags.push('翻前範圍 (Preflop Range)', `位置 ${hero.position}`);
    if (state.streetRaiseCount === 2) conceptTags.push(`面對 ${opener ?? ''} 開池`);
    if (state.streetRaiseCount >= 3) conceptTags.push('面對 3-Bet+');

    const aggressiveOpt = options.find((o) => o.action === 'raise' || o.action === 'bet' || o.action === 'all-in');
    if (pre.recommendedAction === 'raise' && (legal.canRaise || legal.canBet)) {
      recommendedAction = legal.canRaise ? 'raise' : 'bet';
      recommendedSizing = aggressiveOpt?.amount ?? legal.minBetOrRaiseTo;
      if (recommendedSizing >= legal.maxBetOrRaiseTo) recommendedAction = 'all-in';
    } else if (pre.recommendedAction === 'call' && legal.canCall) {
      recommendedAction = 'call';
    } else if (pre.recommendedAction === 'check' && legal.canCheck) {
      recommendedAction = 'check';
    } else {
      recommendedAction = legal.canCheck ? 'check' : 'fold';
    }
    verdict = pre.bucket === 'mixed' ? 'mixed' : 'clear';
    mixedActions = pre.bucket === 'mixed' ? [recommendedAction, legal.canCall ? 'call' : 'fold'] : [recommendedAction];
    summaryZh = pre.reasonZh;
    const limpers = state.actions.filter((a) => a.street === 'preflop' && a.type === 'call' && state.streetRaiseCount <= 1).length;
    if (limpers > 0 && state.streetRaiseCount <= 1 && pre.recommendedAction === 'raise' && toCall > 0) {
      summaryZh = `前面有 ${limpers} 人平跟 (Limp)。${startingHand.notation} 夠強，用「隔離加注 (Iso-Raise)」約 ${2.5 + limpers}–${3 + limpers}BB 把弱牌趕走、爭取單挑與主動權。`;
    }

    whyZh.push(`起手牌 ${startingHand.notation}：${startingHand.tierLabelZh}`);
    if (state.streetRaiseCount <= 1 && toCall > 0 && limpers > 0) {
      whyZh.push(`有 ${limpers} 人平跟、沒人加注 → 平跟者的範圍通常偏弱，適合加注隔離；不夠強就棄牌，不要跟著平跟。`);
    } else if (state.streetRaiseCount <= 1 && toCall > 0) {
      whyZh.push(`前面沒人加注 → 你是「開池者」。標準做法是加注或棄牌，避免平跟 (Limp)。`);
    } else if (state.streetRaiseCount <= 1 && toCall === 0) {
      whyZh.push(`你在大盲且沒人加注 → 可以免費看翻牌；只有強牌才值得加注。`);
    } else if (state.streetRaiseCount === 2) {
      whyZh.push(`有人已加注 → 只用比開池者更強或有位置優勢的牌繼續。`);
    }
    if (analysis && analysis.villains.length) {
      const v = analysis.villains[0];
      whyZh.push(`你對上 ${v.position}（${v.lineZh}，約 ${v.widthPct}% 手牌）的勝率約 ${equity.equityPct}%。`);
    }
    if (toCall > 0) whyZh.push(`跟注需要 ${toCall}，底池賠率 ${potOddsPct}%。`);
  } else if (analysis) {
    const best = analysis.best;
    const sorted = [...options].sort((a, b) => b.evBb - a.evBb);
    const second = sorted.find((o) => o.action !== best.action);
    const gap = second ? best.evBb - second.evBb : 99;
    recommendedAction = best.action;
    recommendedSizing = best.amount && (best.action === 'bet' || best.action === 'raise' || best.action === 'all-in') ? best.amount : undefined;
    verdict = analysis.mixedActions.length > 1 ? 'mixed' : gap < 0.6 ? 'close' : 'clear';

    const madeTxt = madeHand ? madeHand.labelZh : currentHandEval?.descriptionZh ?? '';
    whyZh.push(`你的牌：${madeTxt}${outs.estimatedOuts > 0 ? `，另有 ${outs.estimatedOuts} 張補牌 (Outs)` : ''}。`);
    for (const v of analysis.villains.slice(0, 2)) {
      whyZh.push(`${v.name}（${v.position}）的行動線：${v.lineZh}，推估範圍約 ${v.widthPct}% 手牌。`);
    }
    whyZh.push(`對這些範圍你的勝率 ≈ ${equity.equityPct}%（若當作隨機手牌則是 ${equityVsRandomPct}%，差距就是「讀範圍」的價值）。`);
    if (toCall > 0) {
      whyZh.push(`跟注要投入 ${toCall}，保本勝率 = ${toCall} ÷ (${state.pot} + ${toCall}) = ${potOddsPct}%。${eq * 100 >= potOddsPct ? '勝率高於保本線 ✓' : '勝率低於保本線 ✗'}`);
    }
    if (best.action === 'bet' || best.action === 'raise' || best.action === 'all-in') {
      whyZh.push(`下注的 EV 來自兩部分：對手棄牌（約 ${best.foldEqPct}%）＋ 被跟注時仍有 ${best.eqWhenCalledPct}% 勝率。`);
    }

    if (best.action === 'bet' || best.action === 'raise') {
      const strongValue = (best.eqWhenCalledPct ?? 0) >= 50;
      conceptTags.push(strongValue ? '價值下注 (Value)' : outs.estimatedOuts >= 8 ? '半詐唬 (Semi-Bluff)' : '詐唬 / 棄牌率 (Fold Equity)');
      summaryZh = strongValue
        ? `${madeTxt}對上對手範圍仍領先，建議${best.labelZh}，讓較差的牌付錢。`
        : `直接攤牌勝率不高，但下注能讓對手棄掉約 ${best.foldEqPct}% 的範圍，${best.labelZh} 是 EV 最高的選擇。`;
    } else if (best.action === 'all-in') {
      conceptTags.push('低 SPR 全下');
      summaryZh = `SPR 只有 ${spr}，${madeTxt}足以把籌碼全部投入，全下 EV 最高。`;
    } else if (best.action === 'call') {
      conceptTags.push(`底池賠率 ${potOddsPct}%`, '抓詐唬 / 跟注 (Bluff-Catch)');
      summaryZh = `對手的範圍中仍有不少比你差的牌（或你有聽牌），勝率 ${equity.equityPct}% 高於保本 ${potOddsPct}%，跟注 EV ${best.evBb >= 0 ? '+' : ''}${best.evBb} BB。`;
    } else if (best.action === 'check') {
      conceptTags.push('底池控制 (Pot Control)');
      summaryZh = `下注時對手只會用更強的牌跟注，${madeTxt}此時過牌最划算（保留攤牌價值、避免被加注）。`;
    } else {
      conceptTags.push('紀律棄牌');
      summaryZh = `對手行動線代表很強的範圍，你的勝率 ${equity.equityPct}% 不足保本 ${potOddsPct}%，棄牌省下籌碼。`;
    }
    if (verdict === 'mixed') {
      summaryZh += `（${analysis.mixedActions.map(actionZh).join(' / ')} 的 EV 相近，屬於混合策略，兩者皆可。）`;
      conceptTags.push('混合策略 (Mixed)');
    }
    if (boardTexture) conceptTags.push(boardTexture.wetnessLabelZh);
  }

  const confidencePct = verdict === 'clear' ? 88 : verdict === 'close' ? 70 : 52;
  const evFoldBb = 0;

  const snapshot: LiveCoachSnapshot = {
    street: state.street,
    position: hero.position,
    startingHand,
    currentHandEval,
    madeHand,
    equity,
    equityVsRandomPct,
    outs,
    boardTexture,
    potOddsPct,
    mdfPct,
    spr,
    evCallBb,
    evFoldBb,
    recommendedAction,
    recommendedSizing,
    verdict,
    confidencePct,
    mixedActions,
    summaryZh,
    whyZh,
    conceptTags,
    options,
    villains: analysis?.villains ?? [],
    primaryVillain: analysis?.primaryVillain ?? null,
    inPosition: analysis?.inPosition ?? false,
    rangeMatrix,
  };

  // Only cache snapshots for decision points (avoid unbounded growth while AIs act)
  if (isHeroTurn) {
    if (snapshotCache.size > 24) snapshotCache.clear();
    snapshotCache.set(key, snapshot);
  }
  return snapshot;
}

const normalize = (a: ActionType): ActionType => (a === 'all-in' ? 'raise' : a === 'bet' ? 'raise' : a);

/**
 * Audits a Hero decision right before it is applied, quantifying EV Loss (in BB)
 * and assigning a chess-like accuracy grade (Optimal -> Blunder).
 */
export function auditHeroDecision(
  state: GameState,
  heroSeatIndex: number,
  heroAction: ActionType,
  heroTargetBet?: number,
): DecisionAudit | null {
  const snap = computeLiveCoachSnapshot(state, heroSeatIndex, 900);
  if (!snap) return null;

  const hero = state.seats[heroSeatIndex];
  const legal = getLegalActions(state, heroSeatIndex);

  let normalizedHero: ActionType = heroAction;
  let heroTarget = heroTargetBet;
  if (heroAction === 'all-in') {
    normalizedHero = legal.canRaise ? 'raise' : legal.canBet ? 'bet' : legal.canCall ? 'call' : 'check';
    heroTarget = legal.maxBetOrRaiseTo;
  }
  if (normalizedHero === 'fold' && !legal.canFold) normalizedHero = 'check';
  if ((normalizedHero === 'bet' || normalizedHero === 'raise') && heroTarget === undefined) {
    heroTarget = legal.minBetOrRaiseTo;
  }
  if (heroTarget !== undefined) {
    heroTarget = Math.max(legal.minBetOrRaiseTo, Math.min(legal.maxBetOrRaiseTo, Math.round(heroTarget)));
  }

  // Price the exact option the hero chose
  let options = snap.options;
  const isAggro = normalizedHero === 'bet' || normalizedHero === 'raise';
  let heroOpt = options.find((o) =>
    isAggro
      ? (o.action === 'bet' || o.action === 'raise' || o.action === 'all-in') && o.amount === heroTarget
      : o.action === normalizedHero,
  );
  if (!heroOpt && isAggro && heroTarget !== undefined) {
    const re = analyzeDecision(state, heroSeatIndex, { iterations: 600, extraTargets: [heroTarget] });
    if (re) {
      options = re.options;
      heroOpt = re.options.find((o) => (o.action === 'bet' || o.action === 'raise' || o.action === 'all-in') && o.amount === heroTarget);
    }
  }
  const bestOpt = options.reduce<ActionOption | undefined>((b, o) => (!b || o.evBb > b.evBb ? o : b), undefined);
  const evHeroBb = heroOpt?.evBb ?? 0;
  const evOptimalBb = Math.max(evHeroBb, bestOpt?.evBb ?? 0);

  const matchesFamily = normalize(normalizedHero) === normalize(snap.recommendedAction);
  const inMixed = snap.mixedActions.some((m) => normalize(m) === normalize(normalizedHero));
  let evLossBb: number;

  if (state.street === 'preflop') {
    // Preflop strategy is anchored on the solver-style charts; EV numbers are shown for context.
    if (matchesFamily || inMixed) {
      evLossBb = 0;
    } else if (snap.recommendedAction === 'fold') {
      evLossBb = normalizedHero === 'raise' || normalizedHero === 'bet' ? 1.6 : 1.0;
      // Calling a tiny completion / limping is a smaller leak than raising junk
      if (normalizedHero === 'call' && legal.toCall <= state.config.bigBlind / 2) evLossBb = 0.6;
    } else if (normalizedHero === 'fold') {
      evLossBb = snap.recommendedAction === 'call' ? 1.0 : 1.5;
    } else if (snap.recommendedAction === 'raise' || snap.recommendedAction === 'all-in') {
      evLossBb = 0.75; // passive call instead of raise
    } else {
      evLossBb = 0.9; // raise instead of call
    }
    // Scale with how much is at stake (facing 3-bets/4-bets costs more)
    if (state.streetRaiseCount >= 3 && evLossBb > 0) evLossBb *= 1.6;
    evLossBb = Number(evLossBb.toFixed(2));
  } else {
    evLossBb = Math.max(0, Number((evOptimalBb - evHeroBb).toFixed(2)));
    if (inMixed) evLossBb = Math.min(evLossBb, 0.1);
  }

  let grade: DecisionAudit['grade'] = 'optimal';
  if (evLossBb <= 0.3) grade = 'optimal';
  else if (evLossBb <= 0.9) grade = 'good';
  else if (evLossBb <= 2.0) grade = 'inaccuracy';
  else if (evLossBb <= 4.0) grade = 'mistake';
  else grade = 'blunder';

  const recLabel = `${actionZh(snap.recommendedAction)}${snap.recommendedSizing ? ` ${snap.recommendedSizing}` : ''}`;
  const heroLabel = `${actionZh(normalizedHero)}${isAggro && heroTarget ? ` ${heroTarget}` : ''}`;
  const explanationZh =
    grade === 'optimal' || grade === 'good'
      ? `${heroLabel} ✓ ${inMixed && !matchesFamily ? '（混合策略中的可行選擇）' : ''}${snap.summaryZh}`
      : `建議「${recLabel}」，你選「${heroLabel}」，估計損失 ${evLossBb} BB。${snap.summaryZh}`;

  return {
    handNumber: state.handNumber,
    street: state.street,
    position: hero.position,
    holeCards: [hero.holeCards[0].code, hero.holeCards[1].code],
    board: state.board.map((c) => c.code),
    potBefore: state.pot,
    toCall: legal.toCall,
    heroAction: normalizedHero,
    heroAmount: isAggro ? (heroTarget ?? 0) : normalizedHero === 'call' ? legal.callAmount : 0,
    recommendedAction: snap.recommendedAction,
    recommendedSizing: snap.recommendedSizing,
    equityPct: snap.equity.equityPct,
    potOddsPct: snap.potOddsPct,
    evHeroBb,
    evOptimalBb: Number(evOptimalBb.toFixed(2)),
    evLossBb,
    grade,
    explanationZh,
    conceptTags: snap.conceptTags,
  };
}


export interface LeakDiagnostic {
  metric: string;
  valueLabel: string;
  targetLabel: string;
  status: 'healthy' | 'warning' | 'leak';
  adviceZh: string;
}

/**
 * Compares Hero's HUD stats against winning 6-Max TAG benchmarks to pinpoint leaks
 * before playing against real human opponents.
 */
export function diagnoseHeroLeaks(hud: SeatHUDStats): LeakDiagnostic[] {
  const m = formatHUDMetrics(hud);
  const diags: LeakDiagnostic[] = [];

  if (m.handsPlayed < 3) {
    return [
      {
        metric: '樣本數 (Sample Size)',
        valueLabel: `${m.handsPlayed} 手`,
        targetLabel: '建議 >= 15 手',
        status: 'healthy',
        adviceZh: '目前樣本數尚少，請多打幾手牌後系統將自動診斷你的 VPIP / PFR / 3-Bet / 激進度漏洞！',
      },
    ];
  }

  // 1. VPIP (Voluntarily Put Money In Pot)
  diags.push({
    metric: 'VPIP (入池率)',
    valueLabel: `${m.vpip}%`,
    targetLabel: '20% – 28% (6-Max 贏家標準)',
    status: m.vpip >= 18 && m.vpip <= 30 ? 'healthy' : m.vpip > 38 ? 'leak' : 'warning',
    adviceZh:
      m.vpip > 30
        ? '你的入池過鬆！在真人牌桌上，過多垃圾牌入池會讓你翻後長期處於被壓制 (Dominated) 狀態，請嚴格遵守翻前範圍表。'
        : m.vpip < 18
          ? '你的打法偏緊 (Nit)，容易錯失 CO/BTN 偷盲利潤，也會被優秀真人玩家輕易讀出牌力。'
          : '入池率健康！保持位置紀律，前位緊、後位寬。',
  });

  // 2. PFR & VPIP-PFR Gap
  const gap = m.vpip - m.pfr;
  diags.push({
    metric: 'PFR (翻前加注率) / 平跟差距',
    valueLabel: `${m.pfr}% (Gap ${gap}%)`,
    targetLabel: '16% – 24% (Gap <= 6%)',
    status: gap <= 8 && m.pfr >= 14 ? 'healthy' : gap > 14 ? 'leak' : 'warning',
    adviceZh:
      gap > 10
        ? '你太多「翻前平跟 (Limp / Cold Call)」了！贏家策略強調「要入池就優先加注」來搶主動權與棄牌率。'
        : '翻前主動性良好，有效掌握底池發球權 (Initiative)。',
  });

  // 3. Aggression Factor
  diags.push({
    metric: 'AF (翻後激進因子)',
    valueLabel: `${m.af}`,
    targetLabel: '2.0 – 3.5',
    status: m.af >= 1.8 && m.af <= 4.0 ? 'healthy' : m.af < 1.2 ? 'leak' : 'warning',
    adviceZh:
      m.af < 1.5
        ? '翻後偏被動（偏向跟注而非下注/加注），容易淪為跟注站，錯失價值下注與半詐唬機會。'
        : m.af > 4.0
          ? '翻後過於激進，容易被真人玩家設陷阱抓詐唬，記得在中等牌力適當 Check 控池。'
          : '翻後攻守平衡，下注與跟注比例健康。',
  });

  // 4. 3-Bet %
  if (hud.threeBetOpps >= 3) {
    diags.push({
      metric: '3-Bet% (反加率)',
      valueLabel: `${m.threeBet}%`,
      targetLabel: '7% – 11%',
      status: m.threeBet >= 6 && m.threeBet <= 13 ? 'healthy' : 'warning',
      adviceZh:
        m.threeBet < 6
          ? '3-Bet 頻率偏低，面對對手的後位偷盲太常棄牌或只平跟，可以適度加入 A5s/KQo 等牌做 3-Bet 反擊。'
          : m.threeBet > 14
            ? '3-Bet 頻率偏高，小心被對手 4-Bet 懲罰。'
            : '3-Bet 頻率落在現代 GTO 理想區間。',
    });
  }

  return diags;
}
