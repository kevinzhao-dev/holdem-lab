import type { Card } from '../engine/types.ts';

export interface BoardTextureAnalysis {
  wetness: 'dry' | 'medium' | 'wet';
  wetnessLabelZh: string;
  suitStructureZh: string;
  pairedStatusZh: string;
  connectivityZh: string;
  tags: string[];
  cbetGuidanceZh: string;
}

/**
 * Classifies postflop board texture (Dry/Wet, Monotone/Two-Tone/Rainbow, Paired, Connected)
 * and provides actionable GTO C-Bet & sizing advice for learners.
 */
export function analyzeBoardTexture(board: readonly Card[]): BoardTextureAnalysis | null {
  if (board.length < 3) return null;

  const suitCounts = new Map<string, number>();
  const rankCounts = new Map<number, number>();
  for (const c of board) {
    suitCounts.set(c.suit, (suitCounts.get(c.suit) ?? 0) + 1);
    rankCounts.set(c.rank, (rankCounts.get(c.rank) ?? 0) + 1);
  }

  const maxSuit = Math.max(...suitCounts.values());
  const maxRankCount = Math.max(...rankCounts.values());
  const uniqueRanks = Array.from(rankCounts.keys()).sort((a, b) => a - b);

  const tags: string[] = [];
  let wetnessScore = 0;

  let suitStructureZh = '彩虹面 (Rainbow)';
  if (maxSuit >= 3) {
    suitStructureZh = maxSuit >= 4 ? '四同花面 (4-Flush)' : '單花面 (Monotone)';
    tags.push(maxSuit >= 4 ? '4-Flush' : 'Monotone');
    wetnessScore += 3;
  } else if (maxSuit === 2) {
    suitStructureZh = '雙花聽牌面 (Two-Tone)';
    tags.push('Two-Tone');
    wetnessScore += 1;
  } else {
    tags.push('Rainbow');
  }

  let pairedStatusZh = '無公對 (Unpaired)';
  if (maxRankCount >= 3) {
    pairedStatusZh = '公牌三條 (Trips Board)';
    tags.push('Trips');
    wetnessScore -= 1;
  } else if (maxRankCount === 2) {
    pairedStatusZh = '公對面 (Paired Board)';
    tags.push('Paired');
    wetnessScore -= 1;
  }

  // Straight connectivity: count max cards within a 5-rank window
  let maxInWindow = 1;
  for (const start of uniqueRanks) {
    const cnt = uniqueRanks.filter((r) => r >= start && r <= start + 4).length;
    if (cnt > maxInWindow) maxInWindow = cnt;
  }
  // Wheel check
  const wheelCnt = uniqueRanks.filter((r) => r === 14 || r <= 5).length;
  if (wheelCnt > maxInWindow) maxInWindow = wheelCnt;

  let connectivityZh = '高度分散 (Disconnected)';
  if (maxInWindow >= 4) {
    connectivityZh = '四連張順面 (4-Straight)';
    tags.push('4-Straight');
    wetnessScore += 3;
  } else if (maxInWindow === 3) {
    connectivityZh = '緊密連張 (Connected)';
    tags.push('Connected');
    wetnessScore += 2;
  } else if (maxInWindow === 2) {
    connectivityZh = '輕微關聯 (Semi-Connected)';
    wetnessScore += 1;
  } else {
    tags.push('Disconnected');
  }

  const highCount = uniqueRanks.filter((r) => r >= 11).length;
  if (highCount >= 2) tags.push('Broadway-Heavy');
  else if (Math.max(...uniqueRanks) <= 9) tags.push('Low-Board');

  let wetness: 'dry' | 'medium' | 'wet' = 'medium';
  let wetnessLabelZh = '中性牌面 (Dynamic / Medium)';
  let cbetGuidanceZh =
    '中性牌面建議採用混合策略：強牌與優質聽牌用 50%–66% 底池持續下注 (C-Bet)，中等牌力適當過牌控池。';

  if (wetnessScore <= 1) {
    wetness = 'dry';
    wetnessLabelZh = '乾燥牌面 (Dry)';
    cbetGuidanceZh =
      '乾燥牌面雙方都難以擊中強牌，翻前加注者 (PFR) 範圍優勢明顯，適合高頻率小尺度 C-Bet（約 25%–33% 底池）。';
  } else if (wetnessScore >= 3) {
    wetness = 'wet';
    wetnessLabelZh = '濕潤牌面 (Wet / Coordinated)';
    cbetGuidanceZh =
      '濕潤牌面聽牌眾多且牌力容易反轉：C-Bet 頻率應降低，但一旦下注需使用較大尺度（66%–80% 底池）剝奪對手聽牌賠率。';
  }

  return {
    wetness,
    wetnessLabelZh,
    suitStructureZh,
    pairedStatusZh,
    connectivityZh,
    tags,
    cbetGuidanceZh,
  };
}
