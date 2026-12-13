import type { PersonaId } from '../engine/types.ts';

export interface PersonaProfile {
  id: PersonaId;
  nameZh: string;
  shortTag: string;
  descriptionZh: string;
  exploitHintZh: string;
  /** Preflop wideness shift: negative = tighter, positive = looser */
  preflopLooseness: number;
  /** Postflop aggression multiplier (0.5 .. 1.6) */
  aggression: number;
  /** Probability of bluffing with weak/draw hands when checked to */
  bluffFrequency: number;
  /** Willingness to call down marginal hands (equity discount in %) */
  callDownStickiness: number;
  /** 3-Bet frequency multiplier */
  threeBetTendency: number;
  llmSystemGuidance: string;
}

export const PERSONAS: Record<PersonaId, PersonaProfile> = {
  'gto-pro': {
    id: 'gto-pro',
    nameZh: 'GTO 均衡大師 (Solver Pro)',
    shortTag: 'GTO',
    descriptionZh: '嚴格遵守位置範圍、底池賠率、MDF 防守與極化下注尺度，極難被剝削。',
    exploitHintZh: '對付 GTO 型玩家必須維持自身範圍平衡，切忌過度棄牌或無腦詐唬。',
    preflopLooseness: 0,
    aggression: 1.05,
    bluffFrequency: 0.24,
    callDownStickiness: 2,
    threeBetTendency: 1.05,
    llmSystemGuidance:
      'You play strong modern Game Theory Optimal (GTO) No-Limit Holdem. Respect position, SPR, board texture, MDF, blockers, and balanced value-to-bluff ratios. Size bets strategically (33% on dry boards, 66-75% on wet boards, polarized on river).',
  },
  'tag-reg': {
    id: 'tag-reg',
    nameZh: '緊兇常客 (TAG Regular)',
    shortTag: 'TAG',
    descriptionZh: '真人現金桌最常見的盈利常客：翻前精選起手牌、翻後果斷價值下注與紀律棄牌。',
    exploitHintZh: '對抗 TAG 可適度增加後位 3-Bet 施壓，並尊重他在轉牌/河牌的大額加注。',
    preflopLooseness: -4,
    aggression: 1.15,
    bluffFrequency: 0.18,
    callDownStickiness: 0,
    threeBetTendency: 1.0,
    llmSystemGuidance:
      'You are a disciplined Tight-Aggressive (TAG) winning cash-game regular. Play tight from early position, open-raise aggressively in late position, value bet strong hands cleanly, and fold marginal hands facing heavy river pressure.',
  },
  'lag-crusher': {
    id: 'lag-crusher',
    nameZh: '鬆兇高壓 (LAG Crusher)',
    shortTag: 'LAG',
    descriptionZh: '高段位鬆兇玩家：寬範圍開池與 3-Bet、善用位置浮動跟注 (Float) 與雙重開火施壓。',
    exploitHintZh: '對抗 LAG 不要輕易交出底池，可用強牌設陷阱 (Slowplay) 並放寬抓詐唬範圍。',
    preflopLooseness: 10,
    aggression: 1.4,
    bluffFrequency: 0.36,
    callDownStickiness: 4,
    threeBetTendency: 1.45,
    llmSystemGuidance:
      'You are a sharp Loose-Aggressive (LAG) crusher. Apply relentless positional pressure, attack capped ranges with well-timed 3-bets, semi-bluff strong draws aggressively, and fire multi-street bluffs on scary turn/river runouts.',
  },
  'calling-station': {
    id: 'calling-station',
    nameZh: '跟注站 (Calling Station)',
    shortTag: 'FISH',
    descriptionZh: '線下牌桌常見的娛樂玩家：翻前愛平跟看牌、抓到任何對子或聽牌都捨不得棄牌。',
    exploitHintZh: '剝削黃金法則：永遠不要純詐唬跟注站！用頂對以上牌力大尺度薄價值下注 (Thin Value)。',
    preflopLooseness: 18,
    aggression: 0.55,
    bluffFrequency: 0.06,
    callDownStickiness: 14,
    threeBetTendency: 0.35,
    llmSystemGuidance:
      'You play like a realistic recreational Calling Station. You love seeing flops with suited/connected/broadway cards, prefer calling rather than raising or folding when you have any pair or draw, and rarely bluff.',
  },
  'nit-rock': {
    id: 'nit-rock',
    nameZh: '緊弱石頭 (Nit / Rock)',
    shortTag: 'NIT',
    descriptionZh: '極度保守的玩家：只玩頂級強牌，一旦他突然大額加注通常就是超強怪物牌。',
    exploitHintZh: '剝削黃金法則：頻繁偷他的盲注，且在他反擊加注時立刻紀律棄牌！',
    preflopLooseness: -12,
    aggression: 0.8,
    bluffFrequency: 0.05,
    callDownStickiness: -6,
    threeBetTendency: 0.65,
    llmSystemGuidance:
      'You play like a very tight, risk-averse Nit. Fold marginal spots, mostly enter pots with strong hands (pairs, high broadways), avoid big bluffs, and build pots primarily when holding two pair or better.',
  },
  maniac: {
    id: 'maniac',
    nameZh: '瘋狂激進 (Maniac)',
    shortTag: 'MNC',
    descriptionZh: '超高頻率加注與詐唬的波動型玩家，把每個底池都變成高張力心理戰。',
    exploitHintZh: '剝削黃金法則：縮緊入池但加大跟注抓詐唬比例，讓對手自己把籌碼送進來。',
    preflopLooseness: 22,
    aggression: 1.65,
    bluffFrequency: 0.5,
    callDownStickiness: 8,
    threeBetTendency: 1.8,
    llmSystemGuidance:
      'You play like a hyper-aggressive Maniac. Frequently raise preflop, apply heavy pressure with oversized bets and creative bluffs, and put opponents to tough decisions for stacks.',
  },
};

export const PERSONA_LIST: PersonaProfile[] = Object.values(PERSONAS);
