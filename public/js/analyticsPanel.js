import { escapeHtml } from './tableView.js';

const GRADE_LABEL = {
  optimal: '精準 OPTIMAL',
  good: '良好 GOOD',
  inaccuracy: '輕微偏差',
  mistake: '失誤 MISTAKE',
  blunder: '嚴重失誤 BLUNDER',
};

export function renderCoachTab(view) {
  const el = document.getElementById('tab-coach');
  const snap = view.coachSnapshot;
  const coachOn = view.config.coachMode;

  if (!view.handActive) {
    const lastHand = view.recentHands[0];
    if (!lastHand) {
      el.innerHTML = `
        <div class="card-box">
          <h3>🎓 歡迎來到 HoldemLab</h3>
          <p style="color:var(--text-muted); margin:0 0 8px;">
            這裡結合了 <strong>Monte Carlo 勝率引擎</strong>、<strong>13×13 GTO 翻前範圍矩陣</strong>，以及你本機已登入的 <strong>Antigravity / Claude Code / Codex</strong> 付費 AI 對手。
          </p>
          <p style="margin:0;">點擊下方 <strong>「發下一手牌」</strong> 或右上角 <strong>「📚 撲克學院 & 情境題」</strong> 立即開始邊玩邊學！</p>
        </div>
      `;
      return;
    }

    const auditsHtml = lastHand.heroAudits.length
      ? lastHand.heroAudits
          .map(
            (a) => `
          <div class="leak-item ${a.grade === 'mistake' || a.grade === 'blunder' ? 'status-leak' : a.grade === 'inaccuracy' ? 'status-warning' : ''}">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
              <strong>[${a.street.toUpperCase()}] 你選 ${a.heroAction.toUpperCase()}</strong>
              <span class="grade-pill grade-${a.grade}">${GRADE_LABEL[a.grade]} (-${a.evLossBb} BB)</span>
            </div>
            <div style="font-size:12px; color:var(--text-muted); margin-top:4px;">${escapeHtml(a.explanationZh)}</div>
          </div>
        `,
          )
          .join('')
      : '<p style="color:var(--text-muted); margin:0;">本手牌你未面臨需評分的決策。</p>';

    el.innerHTML = `
      <div class="card-box">
        <h3>
          <span>📋 第 #${lastHand.handNumber} 手牌局結算</span>
          <span class="${lastHand.heroNetChips >= 0 ? 'val-good' : 'val-bad'}" style="font-family:var(--font-mono);">
            ${lastHand.heroNetChips >= 0 ? '+' : ''}${lastHand.heroNetChips} (${lastHand.heroNetBb >= 0 ? '+' : ''}${lastHand.heroNetBb} BB)
          </span>
        </h3>
        <div class="metric-grid" style="margin-bottom:10px;">
          <div class="metric-tile">
            <div class="metric-label">本手累計 EV 損失</div>
            <div class="metric-val ${lastHand.totalEvLossBb <= 0.5 ? 'val-good' : lastHand.totalEvLossBb <= 2 ? 'val-warn' : 'val-bad'}">
              -${lastHand.totalEvLossBb} BB
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">決策評分數</div>
            <div class="metric-val val-info">${lastHand.heroAudits.length} 次</div>
          </div>
        </div>
        ${auditsHtml}
      </div>
      <div class="card-box">
        <h3>🧠 呼叫付費 AI 教練深度復盤</h3>
        <p style="font-size:12px; color:var(--text-muted); margin:0 0 8px;">
          可立即使用你已登入的 <strong>agy / claude / codex</strong> 或內建數學引擎，為第 #${lastHand.handNumber} 手撰寫完整教學報告：
        </p>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          <select id="coach-provider-select" class="form-input">
            <option value="builtin-gto">Built-in GTO 數學教練 (即時)</option>
            <option value="agy">Antigravity (agy OAuth)</option>
            <option value="claude">Claude Code (claude OAuth)</option>
            <option value="codex">Codex CLI (codex OAuth)</option>
            <option value="openai-compat">OpenAI-Compatible / Ollama</option>
          </select>
          <button id="btn-run-deep-coach" class="small-btn primary" data-hand="${lastHand.handNumber}">
            開始深度復盤
          </button>
        </div>
        <div id="deep-coach-output" style="margin-top:10px;"></div>
      </div>
    `;
    return;
  }

  if (!snap) {
    el.innerHTML = `<div class="card-box"><p style="color:var(--text-muted); margin:0;">你已棄牌，正在觀看剩餘 AI 對手完成本手牌局（結束後可查看 AI 的完整底牌與思考邏輯）。</p></div>`;
    return;
  }

  if (!coachOn) {
    el.innerHTML = `
      <div class="exam-veil">
        <div style="font-size:15px; font-weight:700; margin-bottom:6px;">🔥 實戰模擬模式進行中</div>
        <div>已隱藏即時勝率與 GTO 提示，完全模擬真人牌桌環境。</div>
        <div style="margin-top:6px; font-size:12px; color:var(--text-muted);">你的每一步決策仍在背景進行科學 EV 稽核，本手結束後將立即揭曉詳細評分！</div>
      </div>
    `;
    return;
  }

  const eq = snap.equity.equityPct;
  const odds = snap.potOddsPct;
  const evPositive = snap.evCallBb >= 0;

  const drawsHtml = snap.outs.draws.length
    ? snap.outs.draws
        .map((d) => `<span class="tag-chip">${escapeHtml(d.labelZh)} (${d.outs} outs)</span>`)
        .join('')
    : '<span style="font-size:12px; color:var(--text-dim);">無明顯聽牌</span>';

  const textureHtml = snap.boardTexture
    ? `
      <div class="card-box">
        <h3>
          <span>🃏 牌面結構分析 (Board Texture)</span>
          <span class="tag-chip">${escapeHtml(snap.boardTexture.wetnessLabelZh)}</span>
        </h3>
        <div style="font-size:12px; color:var(--text-muted); margin-bottom:6px;">
          ${escapeHtml(snap.boardTexture.suitStructureZh)} · ${escapeHtml(snap.boardTexture.pairedStatusZh)} · ${escapeHtml(snap.boardTexture.connectivityZh)}
        </div>
        <div style="font-size:12.5px;">${escapeHtml(snap.boardTexture.cbetGuidanceZh)}</div>
      </div>
    `
    : '';

  const liveAuditsHtml = view.currentHandAudits.length
    ? `
      <div class="card-box">
        <h3>⚡ 本手即時決策評分</h3>
        ${view.currentHandAudits
          .map(
            (a) => `
          <div style="display:flex; justify-content:space-between; align-items:center; font-size:12px; margin-bottom:4px;">
            <span>[${a.street.toUpperCase()}] ${a.heroAction.toUpperCase()}</span>
            <span class="grade-pill grade-${a.grade}">${GRADE_LABEL[a.grade]} (-${a.evLossBb} BB)</span>
          </div>
        `,
          )
          .join('')}
      </div>
    `
    : '';

  el.innerHTML = `
    <div class="advice-callout">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:5px;">
        <strong>💡 GTO 教練建議：${snap.recommendedAction.toUpperCase()}${snap.recommendedSizing ? ` → ${snap.recommendedSizing}` : ''}</strong>
        <span class="code-pill">信心 ${snap.confidencePct}%</span>
      </div>
      <div>${escapeHtml(snap.summaryZh)}</div>
      <div class="tag-list">
        ${snap.conceptTags.map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join('')}
      </div>
    </div>

    <div class="card-box">
      <h3>
        <span>📐 科學數學儀表板 (Monte Carlo ${snap.equity.iterations} 次模擬)</span>
        <span class="code-pill">${snap.startingHand?.notation ?? ''} · ${snap.startingHand?.tier ?? ''}級</span>
      </h3>

      <div class="metric-grid">
        <div class="metric-tile">
          <div class="metric-label">估算勝率 (Equity vs ${snap.equity.opponents}人)</div>
          <div class="metric-val ${eq >= odds ? 'val-good' : 'val-bad'}">${eq}%</div>
        </div>
        <div class="metric-tile">
          <div class="metric-label">跟注所需底池賠率 (Pot Odds)</div>
          <div class="metric-val val-info">${odds > 0 ? `${odds}%` : '免費過牌'}</div>
        </div>
        <div class="metric-tile">
          <div class="metric-label">直接跟注期望值 EV(Call)</div>
          <div class="metric-val ${evPositive ? 'val-good' : 'val-bad'}">${evPositive ? '+' : ''}${snap.evCallBb} BB</div>
        </div>
        <div class="metric-tile">
          <div class="metric-label">SPR / 最小防守頻率 MDF</div>
          <div class="metric-val" style="font-size:14px;">${snap.spr} / ${snap.mdfPct}%</div>
        </div>
      </div>

      <div style="margin-top:9px; font-size:11.5px; color:var(--text-muted); display:flex; justify-content:space-between;">
        <span>勝率 vs 紅線(保本賠率)</span>
        <span>${snap.currentHandEval ? escapeHtml(snap.currentHandEval.descriptionZh) : escapeHtml(snap.startingHand?.tierLabelZh ?? '')}</span>
      </div>
      <div class="bar-track">
        <div class="bar-fill" style="width:${Math.min(100, eq)}%;"></div>
        ${odds > 0 ? `<div class="bar-marker" style="left:${Math.min(98, odds)}%;" title="保本賠率 ${odds}%"></div>` : ''}
      </div>
    </div>

    ${
      snap.outs.cardsToCome > 0
        ? `
      <div class="card-box">
        <h3>
          <span>🎯 聽牌與補牌計算 (Outs &amp; 二四法則)</span>
          <span class="code-pill">${snap.outs.estimatedOuts} Outs ≈ ${snap.outs.ruleOf2And4Pct}%</span>
        </h3>
        <div class="tag-list">${drawsHtml}</div>
      </div>
    `
        : ''
    }

    ${textureHtml}
    ${liveAuditsHtml}
  `;
}

export function renderRangeTab(view, selectedPosOverride) {
  const el = document.getElementById('tab-range');
  const hero = view.seats[view.heroSeatIndex];
  const snap = view.coachSnapshot;
  const activePos = selectedPosOverride || snap?.position || hero?.position || 'BTN';

  // If coach snapshot matches requested position, use its matrix; otherwise build lightweight client mirror from server snapshot or display hint
  const matrix = snap?.rangeMatrix;
  const heroNotation = snap?.startingHand?.notation ?? '';

  if (!matrix) {
    el.innerHTML = `
      <div class="card-box">
        <h3>🧩 13×13 翻前 GTO 範圍矩陣</h3>
        <p style="color:var(--text-muted); margin:0;">發牌後，這裡會自動標示你當前位置（UTG / HJ / CO / BTN / SB / BB）的標準 GTO 翻前開池與 3-Bet 範圍，並以金框高亮你的起手牌！</p>
      </div>
    `;
    return;
  }

  const cellsHtml = matrix.cells
    .map((cell) => {
      const isHero = cell.notation === heroNotation;
      return `<div class="range-cell bucket-${cell.bucket} ${isHero ? 'is-hero-hand' : ''}" title="${cell.notation}: ${cell.bucket}">${cell.notation}</div>`;
    })
    .join('');

  el.innerHTML = `
    <div class="card-box">
      <h3>
        <span>🧩 ${matrix.position} 位置 13×13 GTO 範圍表</span>
        <span class="code-pill">入池率 ~${matrix.openPct}%</span>
      </h3>
      <div style="font-size:12px; color:var(--text-muted);">
        對角線為口袋對子，右上方為同花 (s)，左下方為雜色 (o)。金框為你目前手牌 <strong>${heroNotation || '—'}</strong>。
      </div>
      <div class="range-grid">${cellsHtml}</div>
      <div class="range-legend">
        <span><i class="legend-dot bucket-raise"></i>開池加注 (RFI)</span>
        <span><i class="legend-dot bucket-threebet"></i>3-Bet/4-Bet 價值</span>
        <span><i class="legend-dot bucket-mixed"></i>混合/阻擋牌 3-Bet</span>
        <span><i class="legend-dot bucket-call"></i>防守跟注</span>
        <span><i class="legend-dot bucket-fold"></i>棄牌</span>
      </div>
    </div>
  `;
}

export function renderHudTab(view) {
  const el = document.getElementById('tab-hud');
  const hero = view.seats[view.heroSeatIndex];
  const h = hero.hud;

  const leaksHtml = view.heroLeaks
    .map(
      (lk) => `
    <div class="leak-item status-${lk.status}">
      <div style="display:flex; justify-content:space-between; font-size:12.5px;">
        <strong>${escapeHtml(lk.metric)}</strong>
        <span class="code-pill">${escapeHtml(lk.valueLabel)} / 目標 ${escapeHtml(lk.targetLabel)}</span>
      </div>
      <div style="font-size:12px; color:var(--text-muted); margin-top:4px;">${escapeHtml(lk.adviceZh)}</div>
    </div>
  `,
    )
    .join('');

  const tableHudRows = view.seats
    .map(
      (s) => `
      <tr>
        <td><strong>${escapeHtml(s.name)}</strong></td>
        <td>${s.hud.handsPlayed}</td>
        <td>${s.hud.vpip}%</td>
        <td>${s.hud.pfr}%</td>
        <td>${s.hud.threeBet}%</td>
        <td>${s.hud.af}</td>
        <td class="${s.hud.bbWon >= 0 ? 'val-good' : 'val-bad'}">${s.hud.bbWon >= 0 ? '+' : ''}${s.hud.bbWon}</td>
      </tr>
    `,
    )
    .join('');

  el.innerHTML = `
    <div class="card-box">
      <h3>
        <span>📊 你的實戰 HUD 數據 (累計 ${h.handsPlayed} 手)</span>
        <span class="${h.bbPer100 >= 0 ? 'val-good' : 'val-bad'}" style="font-family:var(--font-mono);">
          ${h.bbPer100 >= 0 ? '+' : ''}${h.bbPer100} BB/100
        </span>
      </h3>
      <div class="metric-grid-4">
        <div class="metric-tile"><div class="metric-label">VPIP</div><div class="metric-val">${h.vpip}%</div></div>
        <div class="metric-tile"><div class="metric-label">PFR</div><div class="metric-val">${h.pfr}%</div></div>
        <div class="metric-tile"><div class="metric-label">3-Bet</div><div class="metric-val">${h.threeBet}%</div></div>
        <div class="metric-tile"><div class="metric-label">C-Bet</div><div class="metric-val">${h.cbet}%</div></div>
        <div class="metric-tile"><div class="metric-label">AF 激進</div><div class="metric-val">${h.af}</div></div>
        <div class="metric-tile"><div class="metric-label">WTSD</div><div class="metric-val">${h.wtsd}%</div></div>
        <div class="metric-tile"><div class="metric-label">W$SD</div><div class="metric-val">${h.wsd}%</div></div>
        <div class="metric-tile"><div class="metric-label">淨盈虧</div><div class="metric-val ${h.bbWon >= 0 ? 'val-good' : 'val-bad'}" style="font-size:14px;">${h.bbWon >= 0 ? '+' : ''}${h.bbWon}BB</div></div>
      </div>
    </div>

    <div class="card-box">
      <h3>🩺 自動漏洞診斷 (Leak Finder · 對標 6-Max 真人贏家)</h3>
      ${leaksHtml}
    </div>

    <div class="card-box">
      <h3>🪑 全桌對手 HUD 監控</h3>
      <table class="seat-config-table">
        <thead>
          <tr><th>玩家</th><th>手數</th><th>VPIP</th><th>PFR</th><th>3B</th><th>AF</th><th>BB</th></tr>
        </thead>
        <tbody>${tableHudRows}</tbody>
      </table>
    </div>
  `;
}

export function renderHistoryTab(view) {
  const el = document.getElementById('tab-history');

  if (view.recentHands.length === 0) {
    el.innerHTML = `
      <div class="card-box">
        <h3>📜 牌局紀錄與 AI 思維解密</h3>
        <p style="color:var(--text-muted); margin:0;">每打完一手牌，系統就會在這裡揭曉所有 AI 對手（AGY / Claude / Codex / GTO）當時的完整手牌、思考推論與延遲數據，讓你徹底看懂高手怎麼思考！</p>
      </div>
    `;
    return;
  }

  const handsHtml = view.recentHands
    .slice(0, 10)
    .map((hand) => {
      const boardStr = hand.board.length ? hand.board.map((c) => c.code).join(' ') : 'Preflop結束';
      const aiThoughts = hand.actions
        .filter((a) => a.aiMeta?.reasoning)
        .map(
          (a) => `
          <div class="thought-line">
            <div style="display:flex; justify-content:space-between; font-size:11px; color:var(--text-muted);">
              <strong>[${a.street.toUpperCase()}] ${escapeHtml(a.playerName)} (${a.position}) → ${a.type.toUpperCase()}${a.totalStreetBet ? ` ${a.totalStreetBet}` : ''}</strong>
              <span>${a.aiMeta.provider} · ${a.aiMeta.latencyMs}ms${a.aiMeta.fallbackUsed ? ' (備援)' : ''}</span>
            </div>
            <div style="margin-top:2px;">${escapeHtml(a.aiMeta.reasoning)}</div>
          </div>
        `,
        )
        .join('');

      const revealedCards = hand.seats
        .map(
          (s) =>
            `<span class="code-pill">${escapeHtml(s.position)} ${escapeHtml(s.name.split(' ')[0])}: ${s.holeCards.map((c) => c.code).join(' ')}${s.folded ? ' (棄)' : ''}</span>`,
        )
        .join(' ');

      return `
        <div class="history-hand-card">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <strong>Hand #${hand.handNumber} · 公共牌: ${escapeHtml(boardStr)}</strong>
            <span class="${hand.heroNetChips >= 0 ? 'val-good' : 'val-bad'}" style="font-family:var(--font-mono); font-weight:700;">
              ${hand.heroNetChips >= 0 ? '+' : ''}${hand.heroNetChips} (${hand.heroNetBb >= 0 ? '+' : ''}${hand.heroNetBb} BB)
            </span>
          </div>
          <div style="margin-top:6px; display:flex; flex-wrap:wrap; gap:4px;">${revealedCards}</div>
          ${aiThoughts || '<div style="font-size:11.5px; color:var(--text-dim); margin-top:5px;">無 AI 行動紀錄</div>'}
        </div>
      `;
    })
    .join('');

  el.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center;">
      <span style="font-size:12px; color:var(--text-muted);">顯示最近 ${Math.min(10, view.recentHands.length)} 手完整復盤與 AI 思考鏈</span>
      <a href="/api/export/history" download="holdem-lab-history.json" class="small-btn" style="text-decoration:none;">⬇ 匯出 JSON</a>
    </div>
    ${handsHtml}
  `;
}

export function renderDeepCoachReviewHtml(review) {
  const mistakes = (review.keyMistakes ?? []).map((m) => `<li>${escapeHtml(m)}</li>`).join('');
  const goods = (review.whatYouDidWell ?? []).map((g) => `<li>${escapeHtml(g)}</li>`).join('');
  return `
    <div class="advice-callout">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
        <strong>🏆 綜合評級：${escapeHtml(review.overallGrade)}</strong>
        <span class="code-pill">${escapeHtml(review.provider)} · ${review.latencyMs}ms${review.fallbackUsed ? ' (備援)' : ''}</span>
      </div>
      <div style="font-weight:700; margin-bottom:6px;">${escapeHtml(review.headline)}</div>
      <div style="font-size:12px; margin-bottom:4px;"><strong>✅ 做得好的地方：</strong><ul style="margin:3px 0 6px 18px; padding:0;">${goods}</ul></div>
      <div style="font-size:12px; margin-bottom:4px;"><strong>⚠️ 可改進之處：</strong><ul style="margin:3px 0 6px 18px; padding:0;">${mistakes}</ul></div>
      <div style="font-size:12px; color:#fef08a;"><strong>🎯 真人桌實戰功課：</strong>${escapeHtml(review.actionableDrill)}</div>
    </div>
  `;
}
