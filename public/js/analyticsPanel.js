import { escapeHtml, fmt, miniCard, PROVIDER_SHORT } from './tableView.js';

export const GRADE_LABEL = {
  optimal: '精準',
  good: '良好',
  inaccuracy: '小偏差',
  mistake: '失誤',
  blunder: '嚴重失誤',
};

const ACTION_ZH = { fold: '棄牌', check: '過牌', call: '跟注', bet: '下注', raise: '加注', 'all-in': '全下' };
const STREET_ZH = { preflop: '翻前', flop: '翻牌', turn: '轉牌', river: '河牌', showdown: '攤牌' };
const VERDICT = {
  clear: ['verdict-clear', '明確'],
  close: ['verdict-close', '些微優勢'],
  mixed: ['verdict-mixed', '混合策略'],
};

const GLOSSARY = {
  equity: '勝率 (Equity)：如果現在把牌全部發完，你平均能分到多少比例的底池。這裡是對「對手依行動推估的範圍」計算，而非對隨機牌。',
  potOdds: '底池賠率 (Pot Odds)：跟注金額 ÷ (底池 + 跟注金額)。勝率高於這個數字，長期跟注就不虧。',
  spr: 'SPR (籌碼底池比)：有效籌碼 ÷ 底池。SPR 越低，越容易用頂對以上全下；越高越要小心大底池。',
  mdf: 'MDF (最小防守頻率)：底池 ÷ (底池 + 下注)。對手下注時，你至少要用這個比例的範圍繼續，否則會被詐唬剝削。',
  ev: 'EV (期望值)：做這個動作長期平均能贏/輸多少 BB（以「現在棄牌 = 0」為基準）。',
};

function help(key) {
  return `<span class="help" title="${escapeHtml(GLOSSARY[key])}">?</span>`;
}

function cardsInline(codes) {
  return `<span class="mini-cards">${codes.map(miniCard).join('')}</span>`;
}

function renderAuditRow(a) {
  const bad = a.grade === 'mistake' || a.grade === 'blunder';
  return `
    <div class="leak-item ${bad ? 'status-leak' : a.grade === 'inaccuracy' ? 'status-warning' : ''}">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
        <strong style="font-size:12.5px;">${STREET_ZH[a.street] ?? a.street} · 你${ACTION_ZH[a.heroAction] ?? a.heroAction}${a.heroAmount && (a.heroAction === 'bet' || a.heroAction === 'raise') ? ` ${fmt(a.heroAmount)}` : ''}</strong>
        <span class="grade-pill grade-${a.grade}">${GRADE_LABEL[a.grade]}${a.evLossBb > 0 ? ` −${a.evLossBb}BB` : ''}</span>
      </div>
      <div style="font-size:11.5px; color:var(--text-3); margin-top:3px;">
        ${cardsInline(a.holeCards)}${a.board.length ? ` · 公牌 ${cardsInline(a.board)}` : ''} · 勝率 ${a.equityPct}%${a.toCall > 0 ? ` vs 保本 ${a.potOddsPct}%` : ''}
      </div>
      <div style="font-size:12px; color:var(--text-2); margin-top:4px;">${escapeHtml(a.explanationZh)}</div>
    </div>`;
}

function renderWelcome() {
  return `
    <div class="coach-card">
      <div class="section-label">開始之前</div>
      <div class="coach-action" style="font-size:18px;">邊玩邊學的三個步驟</div>
      <ol class="why-list">
        <li><strong>先照著教練打。</strong>輪到你時，按鈕上的「★ 教練建議」就是目前 EV 最高的動作，右側會一步步解釋為什麼。</li>
        <li><strong>看懂三個數字：</strong>勝率、底池賠率、EV。勝率 &gt; 底池賠率 → 跟注不虧；EV 最高的動作 → 長期最賺。</li>
        <li><strong>熟練後關掉「即時教學」。</strong>變成真人實戰模式，所有評分在手牌結束後才揭曉，檢驗你是不是真的會了。</li>
      </ol>
    </div>
    <div class="card-box">
      <h3>為什麼這裡的勝率比較「準」？</h3>
      <div style="font-size:12.5px; color:var(--text-2); line-height:1.6;">
        一般勝率計算器把對手當成「隨機兩張牌」。但真人會根據牌力行動：UTG 開池代表前 16% 的牌、河牌大注通常是強牌或詐唬。
        HoldemLab 會依照每位對手的<strong>位置與每條街的行動</strong>推估他的手牌範圍，再用 Monte Carlo 模擬你對這個範圍的勝率 —— 這正是職業牌手「讀範圍」的思考方式。
      </div>
    </div>
    <div class="card-box">
      <h3>快捷鍵</h3>
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px; font-size:12px; color:var(--text-2);">
        <span><kbd>Space</kbd> 發下一手</span><span><kbd>F</kbd> 棄牌</span>
        <span><kbd>C</kbd> 過牌 / 跟注</span><span><kbd>R</kbd> 下注 / 加注</span>
        <span><kbd>A</kbd> 全下</span><span><kbd>1</kbd>–<kbd>5</kbd> 下注尺度</span>
        <span><kbd>↑</kbd><kbd>↓</kbd> ±1 BB</span><span><kbd>Esc</kbd> 關閉視窗</span>
      </div>
    </div>`;
}

function renderHandRecap(view, lastHand) {
  const audits = lastHand.heroAudits.length
    ? lastHand.heroAudits.map(renderAuditRow).join('')
    : '<p style="color:var(--text-2); margin:0; font-size:12.5px;">這手你沒有需要評分的決策（例如直接在大盲免費看牌後對手全棄）。</p>';
  const gradeCounts = lastHand.heroAudits.reduce((acc, a) => ((acc[a.grade] = (acc[a.grade] ?? 0) + 1), acc), {});
  const scenario = lastHand.scenarioTitle ? `<span class="tag-chip">情境題</span>` : '';

  return `
    <div class="card-box">
      <h3>
        <span>第 #${lastHand.handNumber} 手結算 ${scenario}</span>
        <span class="${lastHand.heroNetChips >= 0 ? 'val-good' : 'val-bad'}" style="font-family:var(--font-mono);">
          ${lastHand.heroNetChips >= 0 ? '+' : ''}${fmt(lastHand.heroNetChips)} (${lastHand.heroNetBb >= 0 ? '+' : ''}${lastHand.heroNetBb} BB)
        </span>
      </h3>
      <div class="metric-grid" style="margin-bottom:10px;">
        <div class="metric-tile">
          <div class="metric-label">決策 EV 損失</div>
          <div class="metric-val ${lastHand.totalEvLossBb <= 0.5 ? 'val-good' : lastHand.totalEvLossBb <= 2 ? 'val-warn' : 'val-bad'}">−${lastHand.totalEvLossBb} BB</div>
        </div>
        <div class="metric-tile">
          <div class="metric-label">評分分佈</div>
          <div style="display:flex; gap:4px; flex-wrap:wrap; margin-top:5px;">
            ${Object.entries(gradeCounts).map(([g, n]) => `<span class="grade-pill grade-${g}">${GRADE_LABEL[g]} ×${n}</span>`).join('') || '<span style="color:var(--text-3); font-size:12px;">—</span>'}
          </div>
        </div>
      </div>
      <div style="font-size:11.5px; color:var(--text-3); margin-bottom:8px;">輸贏有運氣成分；EV 損失才是你能控制的部分。長期把它壓低，就是在變強。</div>
      ${audits}
    </div>
    <div class="card-box">
      <h3>🧠 請 AI 教練深度復盤這手牌</h3>
      <p style="font-size:12px; color:var(--text-2); margin:0 0 8px;">使用你已登入的 agy / claude / codex（或內建數學教練）寫一份完整的中文教學報告：</p>
      <div style="display:flex; gap:6px; flex-wrap:wrap;">
        <select id="coach-provider-select" class="form-input">
          <option value="builtin-gto">內建數學教練（即時）</option>
          <option value="claude">Claude Code (OAuth)</option>
          <option value="codex">Codex CLI (OAuth)</option>
          <option value="agy">Antigravity agy (OAuth)</option>
          <option value="openai-compat">OpenAI 相容 / Ollama</option>
        </select>
        <button id="btn-run-deep-coach" class="small-btn primary" data-hand="${lastHand.handNumber}">開始復盤</button>
      </div>
      <div id="deep-coach-output" style="margin-top:10px;"></div>
    </div>`;
}

function renderEvTable(snap) {
  if (!snap.options?.length) return '';
  const maxAbs = Math.max(0.5, ...snap.options.map((o) => Math.abs(o.evBb)));
  const best = snap.options.reduce((b, o) => (o.evBb > b.evBb ? o : b), snap.options[0]);
  const hasNeg = snap.options.some((o) => o.evBb < 0);
  const zeroAt = hasNeg ? 35 : 0;
  const rows = snap.options
    .map((o) => {
      const span = hasNeg ? (o.evBb >= 0 ? 100 - zeroAt : zeroAt) : 100;
      const w = (Math.abs(o.evBb) / maxAbs) * span;
      const left = o.evBb >= 0 ? zeroAt : zeroAt - w;
      const extra = o.foldEqPct !== undefined ? `棄牌率 ${o.foldEqPct}% · 被跟注勝率 ${o.eqWhenCalledPct}%` : '';
      return `
        <div class="ev-row ${o === best ? 'best' : ''}" title="${escapeHtml(extra)}">
          <span class="ev-name">${o === best ? '★ ' : ''}${escapeHtml(o.labelZh)}</span>
          <span class="ev-bar-track">
            ${hasNeg ? `<span class="ev-zero" style="left:${zeroAt}%"></span>` : ''}
            <span class="ev-bar ${o.evBb >= 0 ? 'pos' : 'neg'}" style="left:${left}%; width:${Math.max(1.5, w)}%"></span>
          </span>
          <span class="ev-val ${o.evBb >= 0 ? 'val-good' : 'val-bad'}">${o.evBb >= 0 ? '+' : ''}${o.evBb}</span>
        </div>`;
    })
    .join('');
  return `
    <div class="card-box">
      <h3><span>各動作期望值 EV（BB）${help('ev')}</span><span class="code-pill">滑鼠移上可看棄牌率</span></h3>
      <div class="ev-rows">${rows}</div>
      ${snap.street === 'preflop' ? '<div style="font-size:11px; color:var(--text-3); margin-top:8px;">翻前建議以 GTO 範圍表為準，EV 數字僅供參考。</div>' : ''}
    </div>`;
}

export function renderCoachTab(view) {
  const el = document.getElementById('tab-coach');
  const snap = view.coachSnapshot;
  const coachOn = view.config.coachMode;

  if (!view.handActive) {
    const lastHand = view.recentHands[0];
    el.innerHTML = lastHand ? renderHandRecap(view, lastHand) : renderWelcome();
    return;
  }

  if (!snap) {
    el.innerHTML = `<div class="card-box"><p style="color:var(--text-2); margin:0; font-size:13px;">你已棄牌。正在看剩下的對手打完這手 —— 結束後可以在「復盤」分頁看到每位 AI 的底牌和思考過程。</p></div>`;
    return;
  }

  if (!coachOn) {
    el.innerHTML = `
      <div class="exam-veil">
        <div style="font-size:15px; font-weight:700; color:var(--text); margin-bottom:6px;">🔥 實戰模式進行中</div>
        <div>勝率、範圍與建議都已隱藏，就像真人牌桌。</div>
        <div style="margin-top:6px; font-size:12px; color:var(--text-3);">每個決策仍在背景評分，本手結束後揭曉。</div>
      </div>`;
    return;
  }

  const waiting = !view.isHeroTurn;
  if (waiting) {
    const eqW = snap.equity.equityPct;
    el.innerHTML = `
      <div class="coach-card">
        <div class="section-label">等待對手行動</div>
        <div class="coach-action" style="font-size:17px;">輪到你時會給出建議</div>
        <p class="coach-summary" style="color:var(--text-2)">趁現在觀察：誰在加注、誰只是跟注？每個動作都會讓系統更新對他範圍的推估。</p>
      </div>
      <div class="card-box">
        <h3><span>目前勝率（對推估範圍）${help('equity')}</span><span class="code-pill">${snap.madeHand ? escapeHtml(snap.madeHand.labelZh) : snap.startingHand?.notation ?? ''}</span></h3>
        <div class="gauge"><div class="gauge-fill" style="width:${Math.min(100, eqW)}%"></div>
          <div class="gauge-ghost" style="left:${Math.min(99, snap.equityVsRandomPct)}%" title="對隨機手牌 ${snap.equityVsRandomPct}%"></div></div>
        <div style="font-size:12px; color:var(--text-2);">${eqW}%（對隨機牌 ${snap.equityVsRandomPct}%）</div>
      </div>
      <div class="card-box">
        <h3>對手範圍推估</h3>
        ${
          snap.villains
            .map((v) => `<div class="villain-row"><div><strong>${escapeHtml(v.name)}</strong> <span class="code-pill">${v.position}</span><div class="villain-line">${escapeHtml(v.lineZh)}</div></div><span class="code-pill">${v.widthPct}%</span></div>`)
            .join('') || '<div style="font-size:12px; color:var(--text-3);">尚無對手入池</div>'
        }
      </div>
      ${view.currentHandAudits.length ? `<div class="card-box"><h3>本手決策評分</h3>${view.currentHandAudits.map(renderAuditRow).join('')}</div>` : ''}`;
    return;
  }

  const eq = snap.equity.equityPct;
  const odds = snap.potOddsPct;
  const [vClass, vLabel] = VERDICT[snap.verdict] ?? VERDICT.clear;
  const sizing = snap.recommendedSizing ? `<small>到 ${fmt(snap.recommendedSizing)}</small>` : '';
  const fillClass = odds > 0 ? (eq >= odds ? 'good' : 'bad') : '';

  const villainsHtml = snap.villains.length
    ? snap.villains
        .map(
          (v) => `
        <div class="villain-row">
          <div>
            <strong>${escapeHtml(v.name)}</strong> <span class="code-pill">${v.position}</span>
            <div class="villain-line">${escapeHtml(v.lineZh)}</div>
          </div>
          <span class="code-pill" title="推估範圍佔全部 1326 種起手組合的比例">${v.widthPct}%</span>
        </div>`,
        )
        .join('')
    : '<div style="font-size:12px; color:var(--text-3);">尚無對手入池</div>';

  const drawsHtml = snap.outs.draws.length
    ? snap.outs.draws.map((d) => `<span class="tag-chip">${escapeHtml(d.labelZh)} · ${d.outs} outs</span>`).join('')
    : '';

  el.innerHTML = `
    <div class="coach-card">
      <div class="coach-head">
        <div>
          <div class="section-label">教練建議</div>
          <div class="coach-action">${ACTION_ZH[snap.recommendedAction] ?? snap.recommendedAction}${sizing}</div>
        </div>
        <span class="verdict ${vClass}">${vLabel}</span>
      </div>
      <p class="coach-summary">${escapeHtml(snap.summaryZh)}</p>
      <ol class="why-list">${snap.whyZh.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ol>
      <div class="tag-list">${snap.conceptTags.map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join('')}</div>
    </div>

    <div class="card-box">
      <h3>
        <span>勝率 vs 保本線 ${help('equity')}</span>
        <span class="code-pill">${snap.startingHand?.notation ?? ''}${snap.madeHand ? ` · ${escapeHtml(snap.madeHand.labelZh)}` : ` · ${snap.startingHand?.tier ?? ''} 級`}</span>
      </h3>
      <div class="gauge">
        <div class="gauge-fill ${fillClass}" style="width:${Math.min(100, eq)}%"></div>
        <div class="gauge-ghost" style="left:${Math.min(99, snap.equityVsRandomPct)}%" title="對隨機手牌的勝率 ${snap.equityVsRandomPct}%"></div>
        ${odds > 0 ? `<div class="gauge-mark" style="left:${Math.min(99, odds)}%"><span>保本 ${odds}%</span></div>` : ''}
      </div>
      <div class="metric-grid">
        <div class="metric-tile">
          <div class="metric-label">對推估範圍勝率 ${help('equity')}</div>
          <div class="metric-val ${odds > 0 ? (eq >= odds ? 'val-good' : 'val-bad') : 'val-info'}">${eq}%</div>
        </div>
        <div class="metric-tile">
          <div class="metric-label">對隨機牌（參考）</div>
          <div class="metric-val" style="color:var(--text-2)">${snap.equityVsRandomPct}%</div>
        </div>
        <div class="metric-tile">
          <div class="metric-label">底池賠率 ${help('potOdds')}</div>
          <div class="metric-val val-info">${odds > 0 ? `${odds}%` : '免費'}</div>
        </div>
        <div class="metric-tile">
          <div class="metric-label">SPR ${help('spr')} / MDF ${help('mdf')}</div>
          <div class="metric-val" style="font-size:15px;">${snap.spr} / ${snap.mdfPct}%</div>
        </div>
      </div>
    </div>

    ${renderEvTable(snap)}

    <div class="card-box">
      <h3><span>對手範圍推估（只用公開資訊）</span><button class="small-btn" id="btn-goto-range">看範圍圖 →</button></h3>
      ${villainsHtml}
    </div>

    ${
      snap.outs.cardsToCome > 0 && snap.outs.draws.length
        ? `<div class="card-box">
            <h3><span>補牌 Outs · 二四法則</span><span class="code-pill">${snap.outs.estimatedOuts} outs ≈ ${snap.outs.ruleOf2And4Pct}%</span></h3>
            <div class="tag-list" style="margin-top:0;">${drawsHtml}</div>
            <div style="font-size:11.5px; color:var(--text-3); margin-top:6px;">翻牌圈 outs×4、轉牌圈 outs×2 ≈ 你在河牌前完成聽牌的機率。</div>
          </div>`
        : ''
    }

    ${
      snap.boardTexture
        ? `<div class="card-box">
            <h3><span>牌面結構</span><span class="tag-chip">${escapeHtml(snap.boardTexture.wetnessLabelZh)}</span></h3>
            <div style="font-size:12px; color:var(--text-3); margin-bottom:5px;">${escapeHtml(snap.boardTexture.suitStructureZh)} · ${escapeHtml(snap.boardTexture.pairedStatusZh)} · ${escapeHtml(snap.boardTexture.connectivityZh)}</div>
            <div style="font-size:12.5px; color:var(--text-2);">${escapeHtml(snap.boardTexture.cbetGuidanceZh)}</div>
          </div>`
        : ''
    }

    ${
      view.currentHandAudits.length
        ? `<div class="card-box"><h3>本手決策評分</h3>${view.currentHandAudits.map(renderAuditRow).join('')}</div>`
        : ''
    }
  `;

  document.getElementById('btn-goto-range')?.addEventListener('click', () => {
    rangeMode = 'villain';
    document.querySelector('.tab-btn[data-tab="range"]')?.click();
    renderRangeTab(view);
  });
}

let rangeMode = 'hero';

export function renderRangeTab(view) {
  const el = document.getElementById('tab-range');
  const snap = view.coachSnapshot;
  const matrix = snap?.rangeMatrix;
  const heroNotation = snap?.startingHand?.notation ?? '';
  const villain = snap?.primaryVillain;

  if (!matrix) {
    el.innerHTML = `
      <div class="card-box">
        <h3>13×13 翻前範圍表</h3>
        <p style="color:var(--text-2); margin:0; font-size:12.5px;">發牌後，這裡會顯示你目前位置（UTG / HJ / CO / BTN / SB / BB）的標準開池與 3-Bet 範圍，並用金框標出你的手牌；切換到「對手範圍」可以看到系統推估的對手手牌熱圖。</p>
      </div>`;
    return;
  }
  if (!view.config.coachMode && view.handActive) {
    el.innerHTML = `<div class="exam-veil">實戰模式中，範圍表在本手結束前隱藏。</div>`;
    return;
  }

  const showVillain = rangeMode === 'villain' && villain;
  let gridHtml;
  let title;
  let legend;
  let note;
  if (showVillain) {
    gridHtml = villain.matrix
      .map((cell) => {
        const a = cell.w;
        const bg = a > 0.02 ? `rgba(255, 107, 107, ${0.12 + a * 0.78})` : 'var(--ink-3)';
        const color = a > 0.02 ? '#fff' : 'var(--text-3)';
        return `<div class="range-cell ${cell.notation === heroNotation ? 'is-hero-hand' : ''}" style="background:${bg}; color:${color}" title="${cell.notation}: ${(a * 100).toFixed(0)}%">${cell.notation}</div>`;
      })
      .join('');
    title = `${escapeHtml(villain.name)}（${villain.position}）推估範圍`;
    legend = `<span><i class="legend-dot" style="background:rgba(255,107,107,0.9)"></i>顏色越深 = 越可能持有</span><span>範圍寬度 ≈ ${villain.widthPct}%</span>`;
    note = `行動線：${escapeHtml(villain.lineZh)}。翻後會依牌面把「不會這樣下注/跟注」的組合降權，所以範圍會隨著每條街變窄。`;
  } else {
    gridHtml = matrix.cells
      .map((cell) => `<div class="range-cell bucket-${cell.bucket} ${cell.notation === heroNotation ? 'is-hero-hand' : ''}" title="${cell.notation}: ${cell.bucket}">${cell.notation}</div>`)
      .join('');
    title = `${matrix.position} 位置 GTO 翻前範圍`;
    legend = `
      <span><i class="legend-dot bucket-raise"></i>開池加注</span>
      <span><i class="legend-dot bucket-threebet"></i>3-Bet/4-Bet 價值</span>
      <span><i class="legend-dot bucket-mixed"></i>混合 / 阻擋牌</span>
      <span><i class="legend-dot bucket-call"></i>跟注防守</span>
      <span><i class="legend-dot bucket-fold"></i>棄牌</span>`;
    note = `對角線是口袋對子，右上是同花 (s)，左下是不同花 (o)。入池率約 ${matrix.openPct}%。金框是你的手牌 <strong>${heroNotation || '—'}</strong>。`;
  }

  el.innerHTML = `
    <div class="card-box">
      <h3>
        <span>${title}</span>
        <span class="range-toggle">
          <button data-mode="hero" class="${!showVillain ? 'active' : ''}">我的範圍表</button>
          <button data-mode="villain" class="${showVillain ? 'active' : ''}" ${villain ? '' : 'disabled title="尚無對手行動可推估"'}>對手範圍</button>
        </span>
      </h3>
      <div style="font-size:12px; color:var(--text-2);">${note}</div>
      <div class="range-grid">${gridHtml}</div>
      <div class="range-legend">${legend}</div>
    </div>`;

  el.querySelectorAll('.range-toggle button').forEach((btn) => {
    btn.addEventListener('click', () => {
      rangeMode = btn.dataset.mode;
      renderRangeTab(view);
    });
  });
}

export function renderHudTab(view) {
  const el = document.getElementById('tab-hud');
  const hero = view.seats[view.heroSeatIndex];
  const h = hero.hud;

  const leaksHtml = view.heroLeaks
    .map(
      (lk) => `
    <div class="leak-item status-${lk.status}">
      <div style="display:flex; justify-content:space-between; gap:6px; font-size:12.5px;">
        <strong>${escapeHtml(lk.metric)}</strong>
        <span class="code-pill">${escapeHtml(lk.valueLabel)} · 目標 ${escapeHtml(lk.targetLabel)}</span>
      </div>
      <div style="font-size:12px; color:var(--text-2); margin-top:4px;">${escapeHtml(lk.adviceZh)}</div>
    </div>`,
    )
    .join('');

  const rows = view.seats
    .map(
      (s) => `
      <tr>
        <td><strong>${escapeHtml(s.name)}</strong>${s.isHuman ? '' : ` <span class="provider-pill p-${s.aiConfig?.provider}">${PROVIDER_SHORT[s.aiConfig?.provider] ?? ''}</span>`}</td>
        <td>${s.hud.handsPlayed}</td>
        <td>${s.hud.vpip}%</td>
        <td>${s.hud.pfr}%</td>
        <td>${s.hud.threeBet}%</td>
        <td>${s.hud.af}</td>
        <td class="${s.hud.bbWon >= 0 ? 'val-good' : 'val-bad'}">${s.hud.bbWon >= 0 ? '+' : ''}${s.hud.bbWon}</td>
      </tr>`,
    )
    .join('');

  el.innerHTML = `
    <div class="card-box">
      <h3>
        <span>你的 HUD（${h.handsPlayed} 手）</span>
        <span class="${h.bbPer100 >= 0 ? 'val-good' : 'val-bad'}" style="font-family:var(--font-mono);">${h.bbPer100 >= 0 ? '+' : ''}${h.bbPer100} BB/100</span>
      </h3>
      <div class="metric-grid-4">
        <div class="metric-tile" title="主動把錢放進底池的比例"><div class="metric-label">VPIP</div><div class="metric-val">${h.vpip}%</div></div>
        <div class="metric-tile" title="翻前加注比例"><div class="metric-label">PFR</div><div class="metric-val">${h.pfr}%</div></div>
        <div class="metric-tile" title="面對開池時反加的比例"><div class="metric-label">3-Bet</div><div class="metric-val">${h.threeBet}%</div></div>
        <div class="metric-tile" title="翻前加注者在翻牌持續下注的比例"><div class="metric-label">C-Bet</div><div class="metric-val">${h.cbet}%</div></div>
        <div class="metric-tile" title="(下注+加注) ÷ 跟注"><div class="metric-label">AF</div><div class="metric-val">${h.af}</div></div>
        <div class="metric-tile" title="看到翻牌後打到攤牌的比例"><div class="metric-label">WTSD</div><div class="metric-val">${h.wtsd}%</div></div>
        <div class="metric-tile" title="攤牌時獲勝比例"><div class="metric-label">W$SD</div><div class="metric-val">${h.wsd}%</div></div>
        <div class="metric-tile"><div class="metric-label">淨輸贏</div><div class="metric-val ${h.bbWon >= 0 ? 'val-good' : 'val-bad'}" style="font-size:14px;">${h.bbWon >= 0 ? '+' : ''}${h.bbWon}</div></div>
      </div>
      <div style="font-size:11.5px; color:var(--text-3); margin-top:8px;">情境題不計入統計。100 手以下的數據波動很大，建議看趨勢而非單一數字。</div>
    </div>
    <div class="card-box">
      <h3>漏洞診斷（對標 6-Max 真人贏家）</h3>
      ${leaksHtml}
    </div>
    <div class="card-box">
      <h3>全桌 HUD — 用數據讀對手</h3>
      <table class="seat-config-table">
        <thead><tr><th>玩家</th><th>手數</th><th>VPIP</th><th>PFR</th><th>3B</th><th>AF</th><th>BB</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div style="font-size:11.5px; color:var(--text-3); margin-top:8px;">VPIP 高、PFR 低 = 跟注站（多價值下注、少詐唬）；VPIP 低 = 緊手（他加注時要尊重）。</div>
    </div>`;
}

export function renderHistoryTab(view) {
  const el = document.getElementById('tab-history');
  if (view.recentHands.length === 0) {
    el.innerHTML = `
      <div class="card-box">
        <h3>牌局紀錄 & AI 思考解密</h3>
        <p style="color:var(--text-2); margin:0; font-size:12.5px;">每手結束後，這裡會公開所有 AI 對手的底牌、每一步的推論與延遲，讓你看懂對手當時在想什麼。</p>
      </div>`;
    return;
  }

  const handsHtml = view.recentHands
    .slice(0, 12)
    .map((hand) => {
      const board = hand.board.length ? cardsInline(hand.board.map((c) => c.code)) : '<span style="color:var(--text-3)">翻前結束</span>';
      const thoughts = hand.actions
        .filter((a) => a.aiMeta?.reasoning)
        .map(
          (a) => `
          <div class="thought-line">
            <div style="display:flex; justify-content:space-between; gap:6px; font-size:11px; color:var(--text-3);">
              <strong style="color:var(--text-2)">${STREET_ZH[a.street] ?? a.street} · ${escapeHtml(a.playerName)} (${a.position}) ${ACTION_ZH[a.type] ?? a.type}${a.totalStreetBet ? ` ${fmt(a.totalStreetBet)}` : ''}</strong>
              <span>${PROVIDER_SHORT[a.aiMeta.provider] ?? a.aiMeta.provider} · ${a.aiMeta.latencyMs}ms${a.aiMeta.fallbackUsed ? ' · 備援' : ''}</span>
            </div>
            <div style="margin-top:2px; color:var(--text);">${escapeHtml(a.aiMeta.reasoning)}</div>
          </div>`,
        )
        .join('');
      const seats = hand.seats
        .map(
          (s) => `<span class="code-pill" style="${s.wonAmount > 0 ? 'border-color:rgba(232,182,76,0.5); color:#ffe2a0;' : ''}">${s.position} ${escapeHtml(s.name.split(' ')[0])} ${cardsInline(s.holeCards.map((c) => c.code))}${s.folded ? ' 棄' : ''}</span>`,
        )
        .join(' ');
      return `
        <details class="history-hand-card" ${hand === view.recentHands[0] ? 'open' : ''}>
          <summary style="cursor:pointer; display:flex; justify-content:space-between; align-items:center; gap:8px; list-style:none;">
            <strong>#${hand.handNumber}${hand.scenarioTitle ? ' · 情境題' : ''} · ${board}</strong>
            <span class="${hand.heroNetChips >= 0 ? 'val-good' : 'val-bad'}" style="font-family:var(--font-mono); font-weight:700;">
              ${hand.heroNetChips >= 0 ? '+' : ''}${fmt(hand.heroNetChips)}
            </span>
          </summary>
          <div style="margin-top:8px; display:flex; flex-wrap:wrap; gap:4px;">${seats}</div>
          ${thoughts || '<div style="font-size:11.5px; color:var(--text-3); margin-top:6px;">無 AI 行動紀錄</div>'}
        </details>`;
    })
    .join('');

  el.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center;">
      <span style="font-size:12px; color:var(--text-2);">最近 ${Math.min(12, view.recentHands.length)} 手 · 點開看 AI 思考鏈</span>
      <a href="/api/export/history" download="holdem-lab-history.json" class="small-btn" style="text-decoration:none;">⬇ 匯出 JSON</a>
    </div>
    ${handsHtml}`;
}

export function renderDeepCoachReviewHtml(review) {
  const mistakes = (review.keyMistakes ?? []).map((m) => `<li>${escapeHtml(m)}</li>`).join('');
  const goods = (review.whatYouDidWell ?? []).map((g) => `<li>${escapeHtml(g)}</li>`).join('');
  return `
    <div class="advice-callout">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
        <strong>綜合評級：${escapeHtml(review.overallGrade)}</strong>
        <span class="code-pill">${escapeHtml(PROVIDER_SHORT[review.provider] ?? review.provider)} · ${review.latencyMs}ms${review.fallbackUsed ? ' · 備援' : ''}</span>
      </div>
      <div style="font-weight:700; margin-bottom:6px;">${escapeHtml(review.headline)}</div>
      ${goods ? `<div style="font-size:12px; margin-bottom:4px;"><strong>✅ 做得好：</strong><ul style="margin:3px 0 6px 18px; padding:0;">${goods}</ul></div>` : ''}
      ${mistakes ? `<div style="font-size:12px; margin-bottom:4px;"><strong>⚠️ 可改進：</strong><ul style="margin:3px 0 6px 18px; padding:0;">${mistakes}</ul></div>` : ''}
      <div style="font-size:12px; color:#ffe2a0;"><strong>🎯 真人桌功課：</strong>${escapeHtml(review.actionableDrill)}</div>
    </div>`;
}
