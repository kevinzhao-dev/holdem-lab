import { analyzeDecision, classifyMadeHand, type ActionOption } from '../analytics/decisionEngine.ts';
import { detectDrawsAndOuts } from '../analytics/equity.ts';
import { RFI_RANGES, getPreflopGtoAdvice, getPreflopHandStrength, huTopPercent } from '../analytics/ranges.ts';
import { getLegalActions } from '../engine/game.ts';
import type { ActionType, GameState, PersonaId, Position } from '../engine/types.ts';
import { PERSONAS, type PersonaProfile } from './personas.ts';

const TIGHTER_POSITION: Record<Position, Position> = {
  BTN: 'CO',
  CO: 'HJ',
  HJ: 'UTG',
  UTG: 'UTG',
  SB: 'CO',
  BB: 'BB',
};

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

  const isHeadsUp = state.seats.filter((s) => !s.sittingOut).length === 2;

  const clampTarget = (desired: number): number =>
    Math.max(legal.minBetOrRaiseTo, Math.min(legal.maxBetOrRaiseTo, Math.round(desired)));

  // ==================== PREFLOP ====================
  if (state.street === 'preflop') {
    const strength = getPreflopHandStrength(seat.holeCards[0], seat.holeCards[1]);
    const opener = state.actions.find(
      (a) => a.street === 'preflop' && (a.type === 'raise' || a.type === 'all-in' || a.type === 'bet'),
    )?.position;
    const gto = getPreflopGtoAdvice(
      seat.holeCards[0],
      seat.holeCards[1],
      seat.position,
      state.streetRaiseCount,
      legal.toCall,
      isHeadsUp,
      opener,
    );

    // Short-stack push/fold (SNG late stages): stacks <= 12BB shove or fold
    const stackBb = (seat.chips + seat.streetBet) / bb;
    if (stackBb <= 12) {
      const pushScore = 58 - stackBb * 1.6 - persona.preflopLooseness * 0.6 + (state.streetRaiseCount >= 2 ? 12 : 0);
      if (strength.score >= pushScore && (legal.canRaise || legal.canCall)) {
        return {
          action: 'all-in',
          amount: legal.maxBetOrRaiseTo,
          reasoning: `[${persona.shortTag}] 只剩 ${stackBb.toFixed(1)} BB，進入 Push/Fold 階段：${strength.notation} 夠強，直接全下搶盲注與棄牌率。`,
          tableTalk: roll < 0.3 ? '全下。' : undefined,
        };
      }
      if (legal.canCheck) {
        return { action: 'check', reasoning: `[${persona.shortTag}] 短碼 ${stackBb.toFixed(1)} BB，免費看牌。` };
      }
      return {
        action: 'fold',
        reasoning: `[${persona.shortTag}] 只剩 ${stackBb.toFixed(1)} BB，${strength.notation} 不在全下範圍內，等待更好的機會。`,
      };
    }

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
      const late = seat.position === 'BTN' || seat.position === 'CO' || seat.position === 'SB';
      const n = strength.notation;
      let inPersonaRange: boolean;
      if (isHeadsUp) {
        // Heads-up: the button opens ~80% (GTO); tighter personas open a smaller top slice
        const pct = persona.id === 'nit-rock' ? 40 : persona.preflopLooseness < 0 ? 62 : 80;
        inPersonaRange = pct >= 80 ? gto.inRfiRange : huTopPercent(pct).has(n);
      } else if (persona.id === 'nit-rock') {
        inPersonaRange = RFI_RANGES.UTG.has(n) && !['66', '77', 'A4s', 'A5s', '87s', '76s', 'T9s', '98s'].includes(n);
      } else if (persona.preflopLooseness < 0) {
        inPersonaRange = RFI_RANGES[TIGHTER_POSITION[seat.position]].has(n) || (late && gto.inRfiRange && roll < 0.4);
      } else {
        inPersonaRange = gto.inRfiRange;
      }
      const wantsOpen =
        inPersonaRange ||
        (persona.preflopLooseness > 0 && adjustedScore >= (late ? 46 : 60)) ||
        (roll < persona.bluffFrequency * 0.35 && (seat.position === 'BTN' || seat.position === 'SB'));

      // Calling stations limp a wide range of "pretty" hands
      if (persona.id === 'calling-station' && legal.canCall && strength.score < 70 && adjustedScore >= 38 && roll < 0.8) {
        return {
          action: 'call',
          reasoning: `[${persona.shortTag}] 拿到可玩牌 ${strength.notation}，選擇平跟便宜看翻牌。`,
        };
      }

      if (wantsOpen) {
        // Calling stations sometimes limp
        if (persona.id === 'calling-station' && strength.score < 70 && legal.canCall && roll < 0.65) {
          return {
            action: 'call',
            reasoning: `[${persona.shortTag}] 拿到可玩牌 ${strength.notation}，選擇平跟便宜看翻牌。`,
          };
        }
        if (legal.canRaise) {
          const limpers = state.actions.filter((a) => a.street === 'preflop' && a.type === 'call').length;
          const mult = (seat.position === 'SB' ? 3.0 : 2.5) + limpers;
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

    const nitFilter = persona.id !== 'nit-rock' || RFI_RANGES.UTG.has(strength.notation);
    const canDefendCall =
      ((gto.recommendedAction === 'call' || gto.recommendedAction === 'raise') && nitFilter) ||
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
  return decidePostflopByEV(state, seatIndex, persona);
}

interface PersonaStyle {
  /** Bias added to an option's EV, as a fraction of the pot */
  bias: Partial<Record<'fold' | 'check' | 'call' | 'value' | 'bluff' | 'raise' | 'all-in', number>>;
  /** Gumbel noise temperature as a fraction of the pot (randomizes close spots) */
  temperature: number;
}

const PERSONA_STYLE: Record<PersonaId, PersonaStyle> = {
  'gto-pro': { bias: {}, temperature: 0.03 },
  'tag-reg': { bias: { value: 0.04, bluff: -0.04, fold: 0.01 }, temperature: 0.05 },
  'lag-crusher': { bias: { value: 0.05, bluff: 0.07, raise: 0.04, fold: -0.03 }, temperature: 0.08 },
  'calling-station': { bias: { call: 0.16, check: 0.05, value: -0.04, bluff: -0.1, raise: -0.08, fold: -0.12 }, temperature: 0.1 },
  'nit-rock': { bias: { fold: 0.09, call: -0.03, bluff: -0.12, raise: -0.04, value: 0.02 }, temperature: 0.05 },
  maniac: { bias: { value: 0.08, bluff: 0.14, raise: 0.08, 'all-in': 0.05, fold: -0.07, check: -0.05 }, temperature: 0.13 },
};

function gumbel(): number {
  const u = Math.min(1 - 1e-9, Math.max(1e-9, Math.random()));
  return -Math.log(-Math.log(u));
}

/**
 * Postflop: price every candidate action with the shared EV engine (equity vs inferred ranges +
 * MDF fold-equity model), then apply the persona's stylistic biases and a little noise so that
 * close spots are mixed like a real player instead of being perfectly predictable.
 */
function decidePostflopByEV(state: GameState, seatIndex: number, persona: PersonaProfile): BotDecision {
  const seat = state.seats[seatIndex];
  const legal = getLegalActions(state, seatIndex);
  const bb = Math.max(1, state.config.bigBlind);
  const analysis = analyzeDecision(state, seatIndex, { iterations: 520 });
  if (!analysis) {
    return { action: legal.canCheck ? 'check' : 'fold', reasoning: `[${persona.shortTag}] 無法估算，保守處理。` };
  }

  const style = PERSONA_STYLE[persona.id] ?? PERSONA_STYLE['gto-pro'];
  const potBb = Math.max(1, state.pot / bb);
  const scored = analysis.options.map((o) => {
    let key: keyof PersonaStyle['bias'] = 'fold';
    if (o.action === 'check' || o.action === 'call' || o.action === 'fold') key = o.action;
    else if (o.action === 'all-in') key = 'all-in';
    else if (o.action === 'raise') key = 'raise';
    else key = (o.eqWhenCalledPct ?? 0) >= 50 ? 'value' : 'bluff';
    let bias = (style.bias[key] ?? 0) * potBb;
    if (o.action === 'raise') bias += ((o.eqWhenCalledPct ?? 0) >= 50 ? style.bias.value ?? 0 : style.bias.bluff ?? 0) * potBb;
    const score = o.evBb + bias + gumbel() * style.temperature * potBb;
    return { o, score };
  });
  scored.sort((a, b) => b.score - a.score);
  const choice: ActionOption = scored[0].o;

  const made = classifyMadeHand(seat.holeCards, state.board);
  const outs = detectDrawsAndOuts(seat.holeCards, state.board);
  const eqPct = analysis.equity.equityPct;
  const tag = `[${persona.shortTag}]`;
  const potOdds = legal.toCall > 0 ? ((legal.toCall / (state.pot + legal.toCall)) * 100).toFixed(1) : '0';
  const villain = analysis.villains[0];
  const vTxt = villain ? `對手 ${villain.position} 行動線「${villain.lineZh}」` : '對手範圍';

  let reasoning: string;
  let tableTalk: string | undefined;
  switch (choice.action) {
    case 'fold':
      reasoning = `${tag} ${made.labelZh}，${vTxt}很強，勝率 ${eqPct}% 低於所需 ${potOdds}%，棄牌。`;
      break;
    case 'check':
      reasoning = `${tag} ${made.labelZh}（勝率 ${eqPct}%），下注只會被更強的牌跟注，過牌控池。`;
      break;
    case 'call':
      reasoning = `${tag} ${made.labelZh}${outs.estimatedOuts ? ` + ${outs.estimatedOuts} outs` : ''}，對${vTxt}勝率 ${eqPct}% ≥ 保本 ${potOdds}%，跟注。`;
      break;
    default: {
      const value = (choice.eqWhenCalledPct ?? 0) >= 50;
      reasoning = value
        ? `${tag} ${made.labelZh}，被跟注時勝率仍有 ${choice.eqWhenCalledPct}%，${choice.labelZh} 拿價值。`
        : `${tag} ${made.labelZh}${outs.estimatedOuts ? `（${outs.estimatedOuts} outs）` : ''}，預估對手棄牌 ${choice.foldEqPct}%，${choice.labelZh} 施壓。`;
      if (choice.action === 'all-in' && Math.random() < 0.5) tableTalk = '我全下，你敢跟嗎？';
      else if (!value && persona.id === 'maniac' && Math.random() < 0.3) tableTalk = '這池我要定了。';
    }
  }

  return {
    action: choice.action,
    amount: choice.amount,
    reasoning,
    tableTalk,
  };
}
