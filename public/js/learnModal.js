import { escapeHtml } from './tableView.js';

const HAND_RANKINGS = [
  ['1. 皇家同花順 (Royal Flush)', 'A♠ K♠ Q♠ J♠ T♠', '最強牌型，同花色的 10-J-Q-K-A。'],
  ['2. 同花順 (Straight Flush)', '9♥ 8♥ 7♥ 6♥ 5♥', '五張同花且連續的牌。'],
  ['3. 鐵支 / 四條 (Four of a Kind)', 'K♠ K♥ K♦ K♣ 9♠', '四張相同點數 + 一張最大踢腳。'],
  ['4. 葫蘆 (Full House)', 'Q♠ Q♥ Q♦ J♣ J♠', '三條 + 一對，先比三條大小。'],
  ['5. 同花 (Flush)', 'A♦ J♦ 8♦ 5♦ 2♦', '五張同花色（不需連續），由最大牌往下比。'],
  ['6. 順子 (Straight)', 'T♣ 9♦ 8♠ 7♥ 6♣', '五張連續點數（A-2-3-4-5 為最小順）。'],
  ['7. 三條 (Three of a Kind)', '7♠ 7♥ 7♦ A♣ K♠', '三張相同點數，暗三條 (Set) 極具隱蔽性。'],
  ['8. 兩對 (Two Pair)', 'A♠ A♥ 9♦ 9♣ K♠', '兩組對子 + 一張踢腳。'],
  ['9. 一對 (One Pair)', 'J♠ J♦ A♣ 8♥ 4♠', '實戰最常贏得底池的牌型，踢腳極為關鍵！'],
  ['10. 高牌 (High Card)', 'A♠ Q♦ 9♣ 6♥ 3♠', '無任何成牌，比單張最大點數。'],
];

export function renderLearnModal(view, onStartScenario) {
  const body = document.getElementById('learn-modal-body');

  const scenariosHtml = view.scenarios
    .map(
      (sc) => `
    <div class="scenario-card">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
        <span class="tag-chip">${escapeHtml(sc.difficulty)}</span>
        <span style="font-size:11px; color:var(--gold);">${escapeHtml(sc.concept)}</span>
      </div>
      <strong style="font-size:13.5px;">${escapeHtml(sc.title)}</strong>
      <div style="font-size:12px; color:var(--text-muted); flex:1;">${escapeHtml(sc.briefZh)}</div>
      <button class="small-btn primary btn-launch-scenario" data-scenario-id="${sc.id}" style="margin-top:4px;">
        🎯 立即上桌演練此情境
      </button>
    </div>
  `,
    )
    .join('');

  const rankingsHtml = HAND_RANKINGS.map(
    ([name, sample, desc]) => `
    <tr>
      <td><strong>${escapeHtml(name)}</strong></td>
      <td><span class="code-pill">${escapeHtml(sample)}</span></td>
      <td style="color:var(--text-muted);">${escapeHtml(desc)}</td>
    </tr>
  `,
  ).join('');

  const personasHtml = view.personas
    .map(
      (p) => `
    <div class="leak-item">
      <div style="display:flex; justify-content:space-between;">
        <strong>${escapeHtml(p.nameZh)}</strong>
        <span class="code-pill">${escapeHtml(p.shortTag)}</span>
      </div>
      <div style="font-size:12px; color:var(--text-muted); margin-top:3px;">${escapeHtml(p.descriptionZh)}</div>
      <div style="font-size:12px; color:#fef08a; margin-top:3px;">⚔️ ${escapeHtml(p.exploitHintZh)}</div>
    </div>
  `,
    )
    .join('');

  body.innerHTML = `
    <div class="card-box">
      <h3>🎯 實戰情境模擬題（針對真人桌最常虧錢的 6 大關鍵時刻）</h3>
      <div class="scenario-grid">${scenariosHtml}</div>
    </div>

    <div class="card-box">
      <h3>📐 真人上桌必背 4 大科學公式（HoldemLab 右側即時幫你算）</h3>
      <div class="metric-grid">
        <div class="metric-tile">
          <div class="metric-label">1. 底池賠率 (Pot Odds)</div>
          <div style="font-size:12.5px; margin-top:4px;">
            <span class="code-pill">需跟注 / (當前底池 + 需跟注)</span><br/>
            例如面對半池下注只需 <strong>25%</strong> 勝率即可保本；滿池下注則需 <strong>33.3%</strong>。
          </div>
        </div>
        <div class="metric-tile">
          <div class="metric-label">2. 二四法則 (Rule of 2 &amp; 4)</div>
          <div style="font-size:12.5px; margin-top:4px;">
            翻牌圈 (還有2張牌)：<span class="code-pill">補牌 Outs × 4%</span><br/>
            轉牌圈 (還有1張牌)：<span class="code-pill">補牌 Outs × 2%</span><br/>
            例：同花聽牌 9 Outs → 翻牌約 36%、轉牌約 18%。
          </div>
        </div>
        <div class="metric-tile">
          <div class="metric-label">3. 位置價值 (Position Is Power)</div>
          <div style="font-size:12.5px; margin-top:4px;">
            行動越晚資訊越多！強度順序：<br/>
            <span class="code-pill">UTG (最緊 ~16%) → HJ → CO → BTN (最賺錢 ~44%)</span>
          </div>
        </div>
        <div class="metric-tile">
          <div class="metric-label">4. 最小防守頻率 (MDF) &amp; SPR</div>
          <div style="font-size:12.5px; margin-top:4px;">
            <span class="code-pill">MDF = 底池 / (底池 + 下注)</span> 防止被無限詐唬。<br/>
            <span class="code-pill">SPR = 有效籌碼 / 底池</span>，SPR &lt; 3 時頂對以上通常適合套池全下。
          </div>
        </div>
      </div>
    </div>

    <div class="card-box">
      <h3>🃏 德州撲克 10 大牌型大小速查表</h3>
      <table class="seat-config-table">
        <thead><tr><th>牌型</th><th>範例</th><th>說明</th></tr></thead>
        <tbody>${rankingsHtml}</tbody>
      </table>
    </div>

    <div class="card-box">
      <h3>🧠 真人牌桌 6 種對手類型與剝削指南</h3>
      ${personasHtml}
    </div>
  `;

  body.querySelectorAll('.btn-launch-scenario').forEach((btn) => {
    btn.addEventListener('click', () => {
      onStartScenario(btn.dataset.scenarioId);
    });
  });
}
