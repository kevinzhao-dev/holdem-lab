import { evaluateHand } from '../engine/evaluator.ts';
import { formatHUDMetrics, getLegalActions } from '../engine/game.ts';
import type {
  ActionType,
  DecisionAudit,
  GameState,
  HandEvalResult,
  PlayerSeat,
  SeatHUDStats,
} from '../engine/types.ts';
import { detectDrawsAndOuts, estimateEquityMonteCarlo, type EquityResult, type OutsAnalysis } from './equity.ts';
import {
  buildRangeMatrix,
  getPreflopGtoAdvice,
  getPreflopHandStrength,
  type RangeCell,
} from './ranges.ts';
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
  equity: EquityResult;
  outs: OutsAnalysis;
  boardTexture: BoardTextureAnalysis | null;
  potOddsPct: number;
  mdfPct: number;
  spr: number;
  evCallBb: number;
  evFoldBb: number;
  recommendedAction: ActionType;
  recommendedSizing?: number;
  confidencePct: number;
  summaryZh: string;
  conceptTags: string[];
  rangeMatrix: {
    position: PlayerSeat['position'];
    cells: RangeCell[];
    openPct: number;
  };
}

/**
 * Computes comprehensive scientific poker analytics & GTO recommendation for the human Hero.
 */
export function computeLiveCoachSnapshot(
  state: GameState,
  heroSeatIndex: number,
  mcIterations = 900,
): LiveCoachSnapshot | null {
  const hero = state.seats[heroSeatIndex];
  if (!hero || hero.holeCards.length < 2) return null;

  const legal = getLegalActions(state, heroSeatIndex);
  const activeOpps = Math.max(
    1,
    state.seats.filter((s) => s.seatIndex !== heroSeatIndex && !s.sittingOut && !s.folded).length,
  );

  const startingHand = getPreflopHandStrength(hero.holeCards[0], hero.holeCards[1]);
  const currentHandEval =
    state.board.length >= 3 ? evaluateHand([...hero.holeCards, ...state.board]) : null;
  const equity = estimateEquityMonteCarlo(hero.holeCards, state.board, activeOpps, mcIterations);
  const outs = detectDrawsAndOuts(hero.holeCards, state.board);
  const boardTexture = analyzeBoardTexture(state.board);

  const bb = Math.max(1, state.config.bigBlind);
  const effectiveStack = Math.min(
    hero.chips,
    Math.max(
      1,
      ...state.seats
        .filter((s) => s.seatIndex !== heroSeatIndex && !s.sittingOut && !s.folded)
        .map((s) => s.chips),
    ),
  );
  const spr = state.pot > 0 ? Number((effectiveStack / state.pot).toFixed(2)) : 0;

  const toCall = legal.toCall;
  const potOddsPct =
    toCall > 0 ? Number(((toCall / (state.pot + toCall)) * 100).toFixed(1)) : 0;

  // Minimum Defense Frequency = Pot_before_bet / (Pot_before_bet + Bet)
  const potBeforeOpponentBet = Math.max(1, state.pot - toCall);
  const mdfPct =
    toCall > 0
      ? Number(((potBeforeOpponentBet / (potBeforeOpponentBet + toCall)) * 100).toFixed(1))
      : 100;

  // Direct Pot-Odds EV of calling (in BB): Eq * (Pot + Call) - (1 - Eq) * Call
  const eq = equity.equityPct / 100;
  const evCallChips = toCall > 0 ? eq * (state.pot + toCall) - (1 - eq) * toCall : eq * state.pot;
  const evCallBb = Number((evCallChips / bb).toFixed(2));
  const evFoldBb = 0;

  const rangeMatrix = buildRangeMatrix(hero.position, Math.max(1, state.streetRaiseCount));
  const conceptTags: string[] = [];

  let recommendedAction: ActionType = legal.canCheck ? 'check' : 'fold';
  let recommendedSizing: number | undefined;
  let confidencePct = 78;
  let summaryZh = '';

  const isHeadsUp = state.seats.filter((s) => !s.sittingOut).length === 2;

  if (state.street === 'preflop') {
    const pre = getPreflopGtoAdvice(
      hero.holeCards[0],
      hero.holeCards[1],
      hero.position,
      state.streetRaiseCount,
      toCall,
      isHeadsUp,
    );
    conceptTags.push('翻前範圍 (Preflop Range)', `位置: ${hero.position}`);
    if (state.streetRaiseCount >= 2) conceptTags.push('3-Bet / 防守策略');

    if (pre.recommendedAction === 'raise' && (legal.canRaise || legal.canBet)) {
      recommendedAction = legal.canRaise ? 'raise' : 'bet';
      const target =
        state.streetRaiseCount <= 1
          ? Math.round(bb * (hero.position === 'SB' ? 3 : 2.5))
          : Math.round(state.currentBet * 3);
      recommendedSizing = Math.max(
        legal.minBetOrRaiseTo,
        Math.min(legal.maxBetOrRaiseTo, target),
      );
      confidencePct = 86;
    } else if (pre.recommendedAction === 'call' && legal.canCall) {
      recommendedAction = 'call';
      confidencePct = 80;
    } else if (pre.recommendedAction === 'check' && legal.canCheck) {
      recommendedAction = 'check';
      confidencePct = 84;
    } else {
      recommendedAction = legal.canCheck ? 'check' : 'fold';
      confidencePct = 85;
    }
    summaryZh = pre.reasonZh;
  } else {
    // Postflop scientific recommendation combining Equity, Pot Odds, Outs, SPR & Texture
    const hasStrongDraw = outs.estimatedOuts >= 8;
    const category = currentHandEval?.category ?? 0;

    if (toCall === 0) {
      // Hero can Check or Bet
      if (equity.equityPct >= 66 || category >= 2) {
        recommendedAction = legal.canBet ? 'bet' : 'check';
        const frac = boardTexture?.wetness === 'wet' ? 0.7 : boardTexture?.wetness === 'dry' ? 0.35 : 0.55;
        recommendedSizing = legal.canBet
          ? Math.max(legal.minBetOrRaiseTo, Math.min(legal.maxBetOrRaiseTo, Math.round(state.pot * frac)))
          : undefined;
        confidencePct = 84;
        conceptTags.push('價值下注 (Value Bet)', boardTexture?.wetness === 'wet' ? '保護底池 (Protection)' : '牌面尺度 (Sizing)');
        summaryZh = `你的牌力勝率達 ${equity.equityPct}%（${currentHandEval?.descriptionZh ?? ''}），建議主動價值下注約 ${Math.round(frac * 100)}% 底池來累積籌碼並收取聽牌費用。`;
      } else if (hasStrongDraw && state.street !== 'river' && legal.canBet) {
        recommendedAction = 'bet';
        recommendedSizing = Math.max(
          legal.minBetOrRaiseTo,
          Math.min(legal.maxBetOrRaiseTo, Math.round(state.pot * 0.55)),
        );
        confidencePct = 74;
        conceptTags.push('半詐唬 (Semi-Bluff)', `聽牌 ${outs.estimatedOuts} Outs`);
        summaryZh = `雖然目前尚未成牌，但你擁有 ${outs.estimatedOuts} 張補牌（二四法則約 ${outs.ruleOf2And4Pct}% 命中率），適合用半詐唬 (Semi-Bluff) 同時爭取棄牌率與成牌價值。`;
      } else {
        recommendedAction = 'check';
        confidencePct = 79;
        conceptTags.push('底池控制 (Pot Control)');
        summaryZh = `目前勝率 ${equity.equityPct}%，屬於中等攤牌價值或空氣牌，建議過牌控池 (Check) 避免把底池做大到自己難以承受的程度。`;
      }
    } else {
      // Facing a bet -> Compare Equity vs Pot Odds + Implied Odds / Raise for Value
      conceptTags.push(`底池賠率 ${potOddsPct}%`, `MDF ${mdfPct}%`);
      if (equity.equityPct >= 72 && legal.canRaise) {
        recommendedAction = 'raise';
        recommendedSizing = Math.max(
          legal.minBetOrRaiseTo,
          Math.min(legal.maxBetOrRaiseTo, Math.round(state.currentBet * 2.8)),
        );
        confidencePct = 87;
        conceptTags.push('價值加注 (Value Raise)');
        summaryZh = `你的勝率高達 ${equity.equityPct}%，遠超過對手下注範圍，建議加注 (Raise) 榨取最大價值（SPR=${spr}）。`;
      } else if (equity.equityPct >= potOddsPct - (hasStrongDraw ? 4 : 0)) {
        recommendedAction = 'call';
        confidencePct = 82;
        if (hasStrongDraw) conceptTags.push('隱含賠率 (Implied Odds)');
        summaryZh = `跟注只需 ${potOddsPct}% 勝率即可保本，而你的估算勝率為 ${equity.equityPct}%（直接 EV ≈ ${evCallBb >= 0 ? '+' : ''}${evCallBb} BB），屬於正期望值跟注。`;
      } else {
        recommendedAction = 'fold';
        confidencePct = 85;
        conceptTags.push('紀律棄牌 (-EV Call Avoidance)');
        summaryZh = `面對此下注你需要至少 ${potOddsPct}% 勝率才划算，但目前勝率僅 ${equity.equityPct}%（跟注期望值 ${evCallBb} BB），長遠來看棄牌能幫你省下籌碼。`;
      }
    }
  }

  return {
    street: state.street,
    position: hero.position,
    startingHand,
    currentHandEval,
    equity,
    outs,
    boardTexture,
    potOddsPct,
    mdfPct,
    spr,
    evCallBb,
    evFoldBb,
    recommendedAction,
    recommendedSizing,
    confidencePct,
    summaryZh,
    conceptTags,
    rangeMatrix,
  };
}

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
  const snap = computeLiveCoachSnapshot(state, heroSeatIndex, 700);
  if (!snap) return null;

  const hero = state.seats[heroSeatIndex];
  const legal = getLegalActions(state, heroSeatIndex);
  const bb = Math.max(1, state.config.bigBlind);

  const normalizedHero: ActionType =
    heroAction === 'all-in' ? (legal.canRaise ? 'raise' : legal.canBet ? 'bet' : 'call') : heroAction;

  const eq = snap.equity.equityPct / 100;
  const potBb = state.pot / bb;
  const callBb = legal.toCall / bb;

  // Estimate action EV in BB
  const evalActionEvBb = (act: ActionType, targetBet?: number): number => {
    if (act === 'fold') return 0;
    if (act === 'check') return eq * potBb;
    if (act === 'call') return eq * (potBb + callBb) - (1 - eq) * callBb;
    // Bet or raise: blend fold equity + showdown equity
    const betChips = Math.max(
      legal.minBetOrRaiseTo,
      Math.min(legal.maxBetOrRaiseTo, targetBet ?? snap.recommendedSizing ?? legal.minBetOrRaiseTo),
    );
    const addedBb = Math.max(0, (betChips - hero.streetBet) / bb);
    const foldEq = act === 'raise' ? 0.34 : 0.38;
    const calledEv = eq * (potBb + addedBb * 2) - (1 - eq) * addedBb;
    return foldEq * potBb + (1 - foldEq) * calledEv;
  };

  const evHeroBb = Number(evalActionEvBb(normalizedHero, heroTargetBet).toFixed(2));
  const evOptRaw = evalActionEvBb(snap.recommendedAction, snap.recommendedSizing);
  const evOptimalBb = Number(Math.max(evHeroBb, evOptRaw).toFixed(2));

  // If hero matched recommended action family, small sizing diff is minimal loss
  let evLossBb = Math.max(0, Number((evOptimalBb - evHeroBb).toFixed(2)));
  if (
    normalizedHero === snap.recommendedAction ||
    (normalizedHero === 'bet' && snap.recommendedAction === 'raise') ||
    (normalizedHero === 'raise' && snap.recommendedAction === 'bet')
  ) {
    evLossBb = Math.min(evLossBb, 0.25);
  } else if (state.street === 'preflop') {
    // Anchor preflop deviations meaningfully even when raw Monte Carlo equity looks close
    if (snap.recommendedAction === 'fold' && (normalizedHero === 'call' || normalizedHero === 'raise')) {
      evLossBb = Math.max(evLossBb, normalizedHero === 'raise' ? 1.8 : 1.1);
    } else if (snap.recommendedAction === 'raise' && normalizedHero === 'fold') {
      evLossBb = Math.max(evLossBb, 1.5);
    } else if (snap.recommendedAction === 'raise' && normalizedHero === 'call') {
      // Open-limping or passive calling with premium
      evLossBb = Math.max(evLossBb, 0.75);
    }
  }

  let grade: DecisionAudit['grade'] = 'optimal';
  if (evLossBb <= 0.35) grade = 'optimal';
  else if (evLossBb <= 0.9) grade = 'good';
  else if (evLossBb <= 2.0) grade = 'inaccuracy';
  else if (evLossBb <= 4.0) grade = 'mistake';
  else grade = 'blunder';

  const explanationZh =
    grade === 'optimal' || grade === 'good'
      ? `精準決策！${snap.summaryZh}`
      : `建議動作為「${snap.recommendedAction.toUpperCase()}」${snap.recommendedSizing ? ` (目標 ${snap.recommendedSizing})` : ''}，與你的「${normalizedHero.toUpperCase()}」相比估計損失 ${evLossBb} BB。原因：${snap.summaryZh}`;

  return {
    handNumber: state.handNumber,
    street: state.street,
    position: hero.position,
    holeCards: [hero.holeCards[0].code, hero.holeCards[1].code],
    board: state.board.map((c) => c.code),
    potBefore: state.pot,
    toCall: legal.toCall,
    heroAction: normalizedHero,
    heroAmount: heroTargetBet ?? legal.callAmount,
    recommendedAction: snap.recommendedAction,
    recommendedSizing: snap.recommendedSizing,
    equityPct: snap.equity.equityPct,
    potOddsPct: snap.potOddsPct,
    evHeroBb,
    evOptimalBb,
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
