import type { ScenarioSetup } from '../engine/game.ts';

export interface TrainingScenario {
  id: string;
  title: string;
  difficulty: '新手 (Beginner)' | '進階 (Intermediate)' | '實戰高手 (Advanced)';
  concept: string;
  briefZh: string;
  setup: ScenarioSetup;
}

/**
 * Six curated real-world poker spots that accelerate learning before playing humans.
 * Seat 0 is always Hero.
 */
export const TRAINING_SCENARIOS: TrainingScenario[] = [
  {
    id: 'btn-steal-vs-bb-3bet',
    title: 'BTN 偷盲面對 BB 3-Bet 防守',
    difficulty: '新手 (Beginner)',
    concept: '位置優勢 + 面對 3-Bet 範圍取捨',
    briefZh:
      '你在 BTN 用 A♠J♠ 開池 2.5BB，BB（激進對手）反加 3-Bet 到 9BB。你有位置優勢且牌面可玩性極佳，該棄牌、跟注還是 4-Bet？',
    setup: {
      id: 'btn-steal-vs-bb-3bet',
      title: 'BTN 偷盲面對 BB 3-Bet 防守',
      dealerSeatIndex: 0, // Hero = BTN
      heroSeatIndex: 0,
      heroHoleCards: ['As', 'Js'],
      villainCards: {
        2: ['Kd', 'Qd'], // BB
      },
      board: [],
      street: 'preflop',
      pot: 120,
      currentBet: 90,
      seatOverrides: {
        0: { chips: 975, streetBet: 25, totalCommitted: 25, lastAction: 'Raise 25', hasActedThisStreet: false },
        1: { chips: 995, folded: true, streetBet: 5, totalCommitted: 5, lastAction: 'Fold' },
        2: { chips: 910, streetBet: 90, totalCommitted: 90, lastAction: 'Raise 90', hasActedThisStreet: true },
        3: { chips: 1000, folded: true, lastAction: 'Fold' },
        4: { chips: 1000, folded: true, lastAction: 'Fold' },
        5: { chips: 1000, folded: true, lastAction: 'Fold' },
      },
      priorActions: [
        { street: 'preflop', seatIndex: 0, type: 'raise', amount: 25, totalStreetBet: 25, potAfter: 40 },
        { street: 'preflop', seatIndex: 1, type: 'fold', amount: 0, totalStreetBet: 5, potAfter: 40 },
        { street: 'preflop', seatIndex: 2, type: 'raise', amount: 80, totalStreetBet: 90, potAfter: 120 },
      ],
    },
  },
  {
    id: 'flop-flush-draw-pot-odds',
    title: '濕潤翻牌面：堅果同花聽牌 + 底池賠率',
    difficulty: '新手 (Beginner)',
    concept: '底池賠率 (Pot Odds) vs 二四法則 (Rule of 2 & 4)',
    briefZh:
      '你手拿 A♥9♥，翻牌發出 K♥7♥2♣。對手持續下注半個底池 (40 進 80)。你擁有 9 張堅果同花補牌與 1 張高牌，計算是否為 +EV 跟注或半詐唬加注！',
    setup: {
      id: 'flop-flush-draw-pot-odds',
      title: '濕潤翻牌面：堅果同花聽牌 + 底池賠率',
      dealerSeatIndex: 0,
      heroSeatIndex: 0,
      heroHoleCards: ['Ah', '9h'],
      villainCards: {
        2: ['Ks', 'Qc'],
      },
      board: ['Kh', '7h', '2c'],
      street: 'flop',
      pot: 120,
      currentBet: 40,
      seatOverrides: {
        0: { chips: 960, streetBet: 0, totalCommitted: 40, hasActedThisStreet: false },
        1: { chips: 995, folded: true, totalCommitted: 5, lastAction: 'Fold' },
        2: { chips: 920, streetBet: 40, totalCommitted: 80, lastAction: 'Bet 40', hasActedThisStreet: true },
        3: { chips: 1000, folded: true, lastAction: 'Fold' },
        4: { chips: 1000, folded: true, lastAction: 'Fold' },
        5: { chips: 1000, folded: true, lastAction: 'Fold' },
      },
      priorActions: [
        { street: 'flop', seatIndex: 2, type: 'bet', amount: 40, totalStreetBet: 40, potAfter: 120 },
      ],
    },
  },
  {
    id: 'dry-board-cbet-sizing',
    title: '乾燥牌面 (K-7-2 彩虹)：C-Bet 尺度控制',
    difficulty: '進階 (Intermediate)',
    concept: '乾燥牌面範圍優勢 + 小尺度高頻 C-Bet',
    briefZh:
      '你在 CO 用 A♦Q♦ 加注，BB 跟注看翻牌。牌面發出 K♣7♠2♦ 彩虹面，BB 過牌給你。雖然你沒擊中對子，但這是典型有利於翻前加注者的乾燥面！',
    setup: {
      id: 'dry-board-cbet-sizing',
      title: '乾燥牌面 (K-7-2 彩虹)：C-Bet 尺度控制',
      dealerSeatIndex: 1, // Seat 0 is CO
      heroSeatIndex: 0,
      heroHoleCards: ['Ad', 'Qd'],
      villainCards: {
        3: ['8s', '7d'],
      },
      board: ['Kc', '7s', '2d'],
      street: 'flop',
      pot: 65,
      currentBet: 0,
      seatOverrides: {
        0: { chips: 970, streetBet: 0, totalCommitted: 30, hasActedThisStreet: false },
        1: { chips: 1000, folded: true, lastAction: 'Fold' },
        2: { chips: 995, folded: true, totalCommitted: 5, lastAction: 'Fold' },
        3: { chips: 970, streetBet: 0, totalCommitted: 30, lastAction: 'Check', hasActedThisStreet: true },
        4: { chips: 1000, folded: true, lastAction: 'Fold' },
        5: { chips: 1000, folded: true, lastAction: 'Fold' },
      },
      priorActions: [
        { street: 'flop', seatIndex: 3, type: 'check', amount: 0, totalStreetBet: 0, potAfter: 65 },
      ],
    },
  },
  {
    id: 'turn-combo-draw-aggression',
    title: '轉牌怪物聽牌 (同花+兩頭順 15 Outs)',
    difficulty: '進階 (Intermediate)',
    concept: '組合聽牌 (Combo Draw) 的勝率反超與半詐唬',
    briefZh:
      '你手拿 J♠T♠，牌面來到 Q♠9♠3♦4♣。你同時聽同花 + 兩頭順（高達 15 張乾淨補牌！）。面對對手過牌，你是免費看河牌還是強力半詐唬？',
    setup: {
      id: 'turn-combo-draw-aggression',
      title: '轉牌怪物聽牌 (同花+兩頭順 15 Outs)',
      dealerSeatIndex: 0,
      heroSeatIndex: 0,
      heroHoleCards: ['Js', 'Ts'],
      villainCards: {
        2: ['Ah', 'Qd'],
      },
      board: ['Qs', '9s', '3d', '4c'],
      street: 'turn',
      pot: 160,
      currentBet: 0,
      seatOverrides: {
        0: { chips: 920, streetBet: 0, totalCommitted: 80, hasActedThisStreet: false },
        1: { chips: 1000, folded: true, lastAction: 'Fold' },
        2: { chips: 920, streetBet: 0, totalCommitted: 80, lastAction: 'Check', hasActedThisStreet: true },
        3: { chips: 1000, folded: true, lastAction: 'Fold' },
        4: { chips: 1000, folded: true, lastAction: 'Fold' },
        5: { chips: 1000, folded: true, lastAction: 'Fold' },
      },
      priorActions: [
        { street: 'turn', seatIndex: 2, type: 'check', amount: 0, totalStreetBet: 0, potAfter: 160 },
      ],
    },
  },
  {
    id: 'river-bluff-catcher-mdf',
    title: '河牌面對滿池下注：抓詐唬與 MDF 計算',
    difficulty: '實戰高手 (Advanced)',
    concept: '最小防守頻率 (MDF) + 阻擋牌 (Blocker) 思考',
    briefZh:
      '牌面來到 A♣T♦6♠3♣2♥（同花聽牌全滅），你手握 A♦J♦ 頂對好踢腳。對手在河牌直接打出滿池下注 (Pot Bet 180 進 180)。運用底池賠率 (33.3%) 與對手詐唬比例做決定！',
    setup: {
      id: 'river-bluff-catcher-mdf',
      title: '河牌面對滿池下注：抓詐唬與 MDF 計算',
      dealerSeatIndex: 0,
      heroSeatIndex: 0,
      heroHoleCards: ['Ad', 'Jd'],
      villainCards: {
        2: ['Kc', 'Jc'], // Missed flush draw bluff!
      },
      board: ['Ac', 'Td', '6s', '3c', '2h'],
      street: 'river',
      pot: 360,
      currentBet: 180,
      seatOverrides: {
        0: { chips: 910, streetBet: 0, totalCommitted: 90, hasActedThisStreet: false },
        1: { chips: 1000, folded: true, lastAction: 'Fold' },
        2: { chips: 730, streetBet: 180, totalCommitted: 270, lastAction: 'Bet 180', hasActedThisStreet: true },
        3: { chips: 1000, folded: true, lastAction: 'Fold' },
        4: { chips: 1000, folded: true, lastAction: 'Fold' },
        5: { chips: 1000, folded: true, lastAction: 'Fold' },
      },
      priorActions: [
        { street: 'river', seatIndex: 2, type: 'bet', amount: 180, totalStreetBet: 180, potAfter: 360 },
      ],
    },
  },
  {
    id: 'utg-dominated-discipline',
    title: '前位 (UTG) 紀律訓練：避開被壓制的牌 (KJo)',
    difficulty: '新手 (Beginner)',
    concept: '反向隱含賠率 (Reverse Implied Odds) 與位置紀律',
    briefZh:
      '你在 6-Max 牌桌的槍口位 (UTG) 拿到 K♣J♦，後面還有 5 個對手未行動。新手最常犯的錯誤就是前位亂開 KJo/ATo 進池後被 AK/KQ/AJ 壓制！',
    setup: {
      id: 'utg-dominated-discipline',
      title: '前位 (UTG) 紀律訓練：避開被壓制的牌 (KJo)',
      dealerSeatIndex: 3, // Seat 0 is UTG! (3=BTN, 4=SB, 5=BB, 0=UTG)
      heroSeatIndex: 0,
      heroHoleCards: ['Kc', 'Jd'],
      villainCards: {
        2: ['Ah', 'Kh'],
      },
      board: [],
      street: 'preflop',
      pot: 15,
      currentBet: 10,
      seatOverrides: {
        0: { chips: 1000, streetBet: 0, totalCommitted: 0, hasActedThisStreet: false },
        1: { chips: 1000, streetBet: 0, totalCommitted: 0 },
        2: { chips: 1000, streetBet: 0, totalCommitted: 0 },
        3: { chips: 1000, streetBet: 0, totalCommitted: 0 },
        4: { chips: 995, streetBet: 5, totalCommitted: 5, lastAction: 'SB 5' },
        5: { chips: 990, streetBet: 10, totalCommitted: 10, lastAction: 'BB 10' },
      },
      priorActions: [],
    },
  },
];
