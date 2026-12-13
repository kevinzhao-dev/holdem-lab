import { detectDrawsAndOuts, estimateEquityMonteCarlo } from '../analytics/equity.ts';
import { getPreflopGtoAdvice, getPreflopHandStrength } from '../analytics/ranges.ts';
import { analyzeBoardTexture } from '../analytics/texture.ts';
import { evaluateHand } from '../engine/evaluator.ts';
import { getLegalActions } from '../engine/game.ts';
import type { ActionType, GameState } from '../engine/types.ts';
import { PERSONAS } from './personas.ts';

export interface BotDecision {
  action: ActionType;
  amount?: number;
  reasoning: string;
  tableTalk?: string;
}

/**
 * Deterministic-math + mixed-strategy GTO/Exploitative poker AI.
 * Strictly reads ONLY the acting seat's own hole cards + public game state.
 */
export function decideWithGtoBot(state: GameState, seatIndex: number): BotDecision {
  const seat = state.seats[seatIndex];
  const persona = PERSONAS[seat.aiConfig?.persona ?? 'gto-pro'];
  const legal = getLegalActions(state, seatIndex);
  const bb = Math.max(1, state.config.bigBlind);
  const roll = Math.random();

  const activeOpps = Math.max(
    1,
    state.seats.filter((s) => s.seatIndex !== seatIndex && !s.sittingOut && !s.folded).length,
  );
  const isHeadsUp = state.seats.filter((s) => !s.sittingOut).length === 2;

  const clampTarget = (desired: number): number =>
    Math.max(legal.minBetOrRaiseTo, Math.min(legal.maxBetOrRaiseTo, Math.round(desired)));

  // ==================== PREFLOP ====================
  if (state.street === 'preflop') {
    const strength = getPreflopHandStrength(seat.holeCards[0], seat.holeCards[1]);
    const gto = getPreflopGtoAdvice(
      seat.holeCards[0],
      seat.holeCards[1],
      seat.position,
      state.streetRaiseCount,
      legal.toCall,
      isHeadsUp,
    );

    const adjustedScore = strength.score + persona.preflopLooseness * 0.85;

    // Facing unopened pot (RFI)
    if (state.streetRaiseCount <= 1) {
      if (legal.toCall === 0) {
        // BB option
        if ((gto.recommendedAction === 'raise' || adjustedScore >= 72) && legal.canRaise) {
          const target = clampTarget(bb * (3 + (roll > 0.6 ? 0.5 : 0)));
          return {
            action: 'raise',
            amount: target,
            reasoning: `[${persona.shortTag}] 大盲拿到 ${strength.notation} (${strength.tier}級)，對平跟底池主動隔離加注。`,
          };
        }
        return {
          action: 'check',
          reasoning: `[${persona.shortTag}] 大盲免費過牌看翻牌，保護過牌範圍。`,
        };
      }

      // Standard open spot
      const wantsOpen =
        gto.inRfiRange ||
        adjustedScore >= (seat.position === 'BTN' || seat.position === 'CO' ? 48 : 64) ||
        (roll < persona.bluffFrequency * 0.35 && (seat.position === 'BTN' || seat.position === 'SB'));

      if (wantsOpen) {
        // Calling stations sometimes limp
        if (persona.id === 'calling-station' && strength.score < 70 && legal.canCall && roll < 0.65) {
          return {
            action: 'call',
            reasoning: `[${persona.shortTag}] 拿到可玩牌 ${strength.notation}，選擇平跟便宜看翻牌。`,
          };
        }
        if (legal.canRaise) {
          const mult = seat.position === 'SB' ? 3.0 : isHeadsUp ? 2.5 : 2.5;
          const target = clampTarget(bb * mult);
          return {
            action: 'raise',
            amount: target,
            reasoning: `[${persona.shortTag}] ${seat.position} 位置使用 ${strength.notation} 標準開池加注 ${mult}BB。`,
          };
        }
        if (legal.canCall) {
          return {
            action: 'call',
            reasoning: `[${persona.shortTag}] 跟注進入底池。`,
          };
        }
      }

      return {
        action: legal.canCheck ? 'check' : 'fold',
        reasoning: `[${persona.shortTag}] ${strength.notation} 在 ${seat.position} 不在開池範圍內，紀律棄牌。`,
      };
    }

    // Facing an open raise (2-bet) or 3-bet+
    const facing3Bet = state.streetRaiseCount >= 3;
    const potOddsPct =
      legal.toCall > 0 ? (legal.toCall / (state.pot + legal.toCall)) * 100 : 0;

    if (
      (gto.bucket === 'threebet' ||
        (!facing3Bet && adjustedScore >= 76 && roll < 0.55 * persona.threeBetTendency) ||
        (!facing3Bet && gto.bucket === 'mixed' && roll < 0.45 * persona.threeBetTendency)) &&
      legal.canRaise
    ) {
      const mult = facing3Bet ? 2.4 : seat.position === 'SB' || seat.position === 'BB' ? 3.5 : 3.0;
      const target = clampTarget(state.currentBet * mult);
      const isShove = target >= legal.maxBetOrRaiseTo * 0.85;
      return {
        action: isShove ? 'all-in' : 'raise',
        amount: isShove ? legal.maxBetOrRaiseTo : target,
        reasoning: `[${persona.shortTag}] 面對${facing3Bet ? '3-Bet' : '開池'}以 ${strength.notation} 進行${facing3Bet ? '4-Bet' : '3-Bet'}反擊施壓。`,
        tableTalk: isShove ? '這把我不退了。' : undefined,
      };
    }

    const canDefendCall =
      gto.recommendedAction === 'call' ||
      gto.recommendedAction === 'raise' ||
      (adjustedScore >= (facing3Bet ? 68 : 48) && potOddsPct <= 36 + persona.callDownStickiness);

    if (canDefendCall && legal.canCall) {
      // Avoid calling off massive 4-bet all-ins with weak suited connectors
      if (legal.toCall > seat.chips * 0.45 && strength.score < 72 && persona.id !== 'calling-station') {
        return {
          action: 'fold',
          reasoning: `[${persona.shortTag}] 對手尺度過大（接近套池），${strength.notation} 勝率不足以跟注全下。`,
        };
      }
      return {
        action: 'call',
        reasoning: `[${persona.shortTag}] ${strength.notation} 在 ${seat.position} 具備足夠底池賠率與翻後可玩性，選擇跟注防守。`,
      };
    }

    return {
      action: legal.canCheck ? 'check' : 'fold',
      reasoning: `[${persona.shortTag}] 面對加注範圍，${strength.notation} 預期 EV 為負，果斷棄牌。`,
    };
  }

  // ==================== POSTFLOP ====================
  const eq = estimateEquityMonteCarlo(seat.holeCards, state.board, activeOpps, 450);
  const evalNow = evaluateHand([...seat.holeCards, ...state.board]);
  const outs = detectDrawsAndOuts(seat.holeCards, state.board);
  const texture = analyzeBoardTexture(state.board);

  const potOddsPct =
    legal.toCall > 0 ? (legal.toCall / (state.pot + legal.toCall)) * 100 : 0;
  const effectiveEq = eq.equityPct + persona.callDownStickiness * 0.6;
  const hasStrongDraw = outs.estimatedOuts >= 8 && state.street !== 'river';

  // Case A: Checked to us (can Check or Bet)
  if (legal.toCall === 0) {
    // 1. Value bet strong hands
    if (eq.equityPct >= 62 || evalNow.category >= 2) {
      // Occasional slowplay trap with monsters on dry boards
      if (evalNow.category >= 3 && texture?.wetness === 'dry' && roll < 0.22 && state.street !== 'river') {
        return {
          action: 'check',
          reasoning: `[${persona.shortTag}] 乾燥牌面擊中超強牌（${evalNow.descriptionZh}），慢打過牌誘敵下注。`,
        };
      }
      if (legal.canBet) {
        const baseFrac =
          state.street === 'river'
            ? 0.72
            : texture?.wetness === 'wet'
              ? 0.68
              : texture?.wetness === 'dry'
                ? 0.35
                : 0.52;
        const sizing = clampTarget(state.pot * baseFrac * (0.9 + roll * 0.25) * Math.min(1.25, persona.aggression));
        return {
          action: sizing >= legal.maxBetOrRaiseTo ? 'all-in' : 'bet',
          amount: sizing,
          reasoning: `[${persona.shortTag}] 持有${evalNow.descriptionZh}（勝率 ${eq.equityPct}%），在${texture?.wetnessLabelZh ?? '此牌面'}主動價值下注。`,
        };
      }
    }

    // 2. Semi-bluff strong draws
    if (hasStrongDraw && legal.canBet && roll < 0.55 * persona.aggression) {
      const sizing = clampTarget(state.pot * 0.58);
      return {
        action: 'bet',
        amount: sizing,
        reasoning: `[${persona.shortTag}] 擁有 ${outs.estimatedOuts} Outs 強聽牌，發動半詐唬 (Semi-Bluff) 兼顧棄牌率與成牌權益。`,
      };
    }

    // 3. Pure C-bet / Positional bluff
    if (legal.canBet && roll < persona.bluffFrequency * (texture?.wetness === 'dry' ? 1.25 : 0.85)) {
      const frac = state.street === 'river' ? 0.75 : 0.36;
      const sizing = clampTarget(state.pot * frac);
      return {
        action: 'bet',
        amount: sizing,
        reasoning: `[${persona.shortTag}] 利用牌面結構與範圍優勢發動${state.street === 'river' ? '極化河牌詐唬' : '小尺度持續下注 (C-Bet)'}。`,
      };
    }

    return {
      action: 'check',
      reasoning: `[${persona.shortTag}] 目前為${evalNow.descriptionZh}（勝率 ${eq.equityPct}%），過牌控池維持範圍平衡。`,
    };
  }

  // Case B: Facing a bet / raise
  // 1. Value raise with monsters or semi-bluff raise with combo draws
  if (
    legal.canRaise &&
    (eq.equityPct >= 76 ||
      (evalNow.category >= 3 && roll < 0.7) ||
      (hasStrongDraw && roll < 0.25 * persona.aggression))
  ) {
    const raiseTarget = clampTarget(state.currentBet * 2.7 + state.pot * 0.25);
    const isShove = raiseTarget >= legal.maxBetOrRaiseTo * 0.85;
    return {
      action: isShove ? 'all-in' : 'raise',
      amount: isShove ? legal.maxBetOrRaiseTo : raiseTarget,
      reasoning:
        eq.equityPct >= 70
          ? `[${persona.shortTag}] 強牌${evalNow.descriptionZh}（勝率 ${eq.equityPct}%），反加建立大底池榨取價值。`
          : `[${persona.shortTag}] 持 ${outs.estimatedOuts} Outs 聽牌反加半詐唬，把對手置於困難處境。`,
    };
  }

  // 2. Call when Equity + Implied Odds beats Pot Odds
  const impliedBonus = hasStrongDraw ? 7 : outs.estimatedOuts >= 4 && state.street !== 'river' ? 3 : 0;
  if (legal.canCall && effectiveEq + impliedBonus >= potOddsPct) {
    return {
      action: 'call',
      reasoning: `[${persona.shortTag}] 底池賠率需 ${potOddsPct.toFixed(1)}%，估算勝率 ${eq.equityPct}%${hasStrongDraw ? `（含 ${outs.estimatedOuts} Outs 隱含賠率）` : ''}，執行正 EV 跟注。`,
    };
  }

  // 3. Occasional bluff-raise on turn/river for LAG/Maniac
  if (legal.canRaise && roll < persona.bluffFrequency * 0.18 && state.street !== 'flop') {
    const raiseTarget = clampTarget(state.currentBet * 2.5);
    return {
      action: 'raise',
      amount: raiseTarget,
      reasoning: `[${persona.shortTag}] 針對對手封頂範圍發動高壓反加詐唬。`,
    };
  }

  return {
    action: 'fold',
    reasoning: `[${persona.shortTag}] 底池賠率需 ${potOddsPct.toFixed(1)}%，目前${evalNow.descriptionZh}勝率僅 ${eq.equityPct}%，紀律棄牌。`,
  };
}
