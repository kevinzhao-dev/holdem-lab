import {
  renderCoachTab,
  renderDeepCoachReviewHtml,
  renderHistoryTab,
  renderHudTab,
  renderRangeTab,
  GRADE_LABEL,
} from './analyticsPanel.js';
import { renderHarnessModal } from './harnessModal.js';
import { renderLearnModal } from './learnModal.js';
import { escapeHtml, fmt, PROVIDER_SHORT, renderPokerTable } from './tableView.js';

let currentView = null;
let aiLoopActive = false;
let aiThinkingSeatIndex = null;
let toastTimer = null;
let feedbackTimer = null;
let busy = false; // prevents double-submits (key repeat, double clicks)

const ACTION_ZH = { fold: '棄牌', check: '過牌', call: '跟注', bet: '下注', raise: '加注', 'all-in': '全下' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * AI reaction time. The server picks a delay inside the user's [min, max] range from how hard the
 * decision was (`thinkMs`); the client reveals the action only once that time has passed.
 */
let reaction = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem('holdemlab.reaction') ?? 'null');
    if (saved && Number.isFinite(saved.minMs) && Number.isFinite(saved.maxMs)) return saved;
  } catch {
    // ignore corrupt value
  }
  return null;
})();
let skipWait = null;

const secs = (ms) => {
  const s = ms / 1000;
  return Number.isInteger(s) ? String(s) : s.toFixed(1);
};

function renderReactionControl(range) {
  if (!range) return;
  document.getElementById('reaction-label').textContent = `${secs(range.minMs)}–${secs(range.maxMs)} 秒`;
  const minEl = document.getElementById('reaction-min');
  const maxEl = document.getElementById('reaction-max');
  if (document.activeElement !== minEl) minEl.value = secs(range.minMs);
  if (document.activeElement !== maxEl) maxEl.value = secs(range.maxMs);
  document.querySelectorAll('.rp-presets button').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.min) * 1000 === range.minMs && Number(b.dataset.max) * 1000 === range.maxMs);
  });
}

async function applyReaction(minMs, maxMs) {
  try {
    const view = await api('/api/config/reaction', 'POST', { minMs, maxMs });
    reaction = view.reaction;
    localStorage.setItem('holdemlab.reaction', JSON.stringify(reaction));
    currentView = { ...currentView, reaction };
    renderReactionControl(reaction);
  } catch (err) {
    showToast(`反應時間設定失敗：${err.message}`);
  }
}

/** Waits `ms` while a seat-timer ticks; Space (skipWait) ends the wait early. */
function waitOrSkip(ms) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      skipWait = null;
      resolve();
    }
    skipWait = done;
  });
}

async function api(url, method = 'GET', body = null) {
  const opts = { method, headers: { 'Content-Type': 'application/json' } };
  if (body !== null) opts.body = JSON.stringify(body);
  const res = await fetch(url, opts);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

/** Immediate feedback right after the Hero acts (coach mode only — exam mode reveals at hand end). */
function showDecisionFeedback(audit) {
  if (!audit || !currentView?.config.coachMode) return;
  const el = document.getElementById('feedback-toast');
  const short = audit.explanationZh.length > 120 ? `${audit.explanationZh.slice(0, 118)}…` : audit.explanationZh;
  el.innerHTML = `
    <span class="grade-pill grade-${audit.grade}">${GRADE_LABEL[audit.grade]}${audit.evLossBb > 0 ? ` −${audit.evLossBb}BB` : ''}</span>
    <div class="fb-text"><strong>${ACTION_ZH[audit.heroAction] ?? audit.heroAction}</strong> · ${escapeHtml(short)}</div>`;
  el.classList.remove('hidden');
  clearTimeout(feedbackTimer);
  const ms = audit.grade === 'optimal' || audit.grade === 'good' ? 3200 : 6500;
  feedbackTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

function renderAll(view) {
  currentView = view;
  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === view.config.mode);
  });
  document.getElementById('coach-mode-toggle').checked = Boolean(view.config.coachMode);

  renderPokerTable(view, aiThinkingSeatIndex);
  renderReactionControl(view.reaction);
  document.getElementById('btn-exit-scenario')?.addEventListener('click', () => dealNextHand());
  renderActionDock(view);

  renderCoachTab(view);
  renderRangeTab(view);
  renderHudTab(view);
  renderHistoryTab(view);

  document.getElementById('btn-run-deep-coach')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    const handNumber = Number(btn.dataset.hand);
    const provider = document.getElementById('coach-provider-select')?.value || 'builtin-gto';
    const out = document.getElementById('deep-coach-output');
    btn.disabled = true;
    out.innerHTML = `<div style="color:var(--brass); font-size:12.5px;">正在請 ${escapeHtml(PROVIDER_SHORT[provider] ?? provider)} 撰寫復盤報告…（外部 AI 通常需 10–40 秒）</div>`;
    try {
      const review = await api('/api/coach/review', 'POST', { handNumber, provider });
      out.innerHTML = renderDeepCoachReviewHtml(review);
    } catch (err) {
      out.innerHTML = `<div style="color:var(--coral); font-size:12px;">復盤失敗：${escapeHtml(err.message)}</div>`;
    } finally {
      btn.disabled = false;
    }
  });
}

/** Contextual sizing presets: preflop in BB / x-raise, postflop in % of pot. */
function sizingPresets(view) {
  const legal = view.legalActions;
  const bb = Math.max(1, view.config.bigBlind);
  const heroStreetBet = view.seats[view.heroSeatIndex]?.streetBet ?? 0;
  const presets = [];
  if (view.street === 'preflop') {
    const limpers = view.actions.filter((a) => a.street === 'preflop' && a.type === 'call').length;
    const raised = view.currentBet > bb;
    if (!raised) {
      for (const m of [2.2, 2.5, 3]) presets.push({ label: `${m}BB`, to: Math.round(bb * (m + limpers)) });
      if (limpers) presets.push({ label: `隔離 ${3 + limpers}BB`, to: Math.round(bb * (3 + limpers)) });
    } else {
      for (const m of [2.5, 3, 4]) presets.push({ label: `${m}x`, to: Math.round(view.currentBet * m) });
    }
  } else {
    const potAfterCall = view.pot + legal.toCall;
    const fracs = legal.canBet ? [0.33, 0.5, 0.75, 1, 1.5] : [0.5, 0.75, 1];
    for (const f of fracs) {
      const to = view.currentBet + Math.round(potAfterCall * f);
      presets.push({ label: f === 1 ? '滿池' : f === 1.5 ? '1.5x 池' : `${Math.round(f * 100)}%`, to });
    }
  }
  return presets
    .map((p) => ({ ...p, to: Math.max(legal.minBetOrRaiseTo, Math.min(legal.maxBetOrRaiseTo, p.to)) }))
    .filter((p, i, arr) => arr.findIndex((q) => q.to === p.to) === i && p.to > heroStreetBet);
}

function renderActionDock(view) {
  const idleEl = document.getElementById('dock-idle');
  const ctrlEl = document.getElementById('dock-controls');
  const statusText = document.getElementById('ai-status-text');
  const dealBtn = document.getElementById('btn-deal-hand');

  if (!view.handActive) {
    idleEl.classList.remove('hidden');
    ctrlEl.classList.add('hidden');
    const over = view.tournament?.over;
    dealBtn.disabled = Boolean(over);
    dealBtn.innerHTML = view.handNumber === 0 ? '開始發牌 <kbd>Space</kbd>' : '下一手 <kbd>Space</kbd>';
    statusText.textContent = over
      ? '本場 SNG 已結束 · 點右上「↻ 重開牌桌」再來一場'
      : view.handNumber === 0
        ? '準備就緒。右側教練會一步步解釋每個決策。'
        : '本手結束 · 右側「教練」可看每個決策的評分';
    return;
  }

  if (!view.isHeroTurn) {
    idleEl.classList.remove('hidden');
    ctrlEl.classList.add('hidden');
    dealBtn.disabled = true;
    const acting = view.seats[view.actingSeatIndex];
    const prov = acting?.aiConfig?.provider;
    statusText.innerHTML = acting
      ? `<span class="dots" style="color:var(--sky)"><span></span><span></span><span></span></span> 等待 ${escapeHtml(acting.name)}${prov && prov !== 'builtin-gto' ? `（${PROVIDER_SHORT[prov]}）` : ''} 行動… <span class="skip-hint">按 <kbd>Space</kbd> 跳過等待</span>`
      : '牌局推進中…';
    return;
  }

  idleEl.classList.add('hidden');
  ctrlEl.classList.remove('hidden');

  const legal = view.legalActions;
  const bb = Math.max(1, view.config.bigBlind);
  const snap = view.coachSnapshot;
  const coach = view.config.coachMode;
  const rec = coach ? snap?.recommendedAction : null;
  const mixed = coach && snap?.verdict === 'mixed' ? new Set(snap.mixedActions) : new Set();

  // Decision line: what it costs, what equity you need, what the coach suggests
  const decision = document.getElementById('decision-line');
  const left = legal.toCall > 0
    ? `面對下注：跟注 <strong>${fmt(legal.callAmount)}</strong> · 需要勝率 ≥ <strong>${snap ? snap.potOddsPct : ((legal.toCall / (view.pot + legal.toCall)) * 100).toFixed(1)}%</strong>`
    : `<strong>可以免費過牌</strong>，或主動下注`;
  const right = coach && snap
    ? `<span class="rec-chip">★ ${ACTION_ZH[snap.recommendedAction] ?? snap.recommendedAction}${snap.recommendedSizing ? ` ${fmt(snap.recommendedSizing)}` : ''}${snap.verdict === 'mixed' ? ' · 混合' : ''}</span>`
    : coach ? '' : '<span style="color:var(--text-3)">實戰模式：提示已隱藏</span>';
  decision.innerHTML = `<span>${left}</span>${right}`;

  const btnFold = document.getElementById('btn-fold');
  const btnCheckCall = document.getElementById('btn-check-call');
  const btnBetRaise = document.getElementById('btn-bet-raise');
  const btnAllIn = document.getElementById('btn-all-in');
  const sizingBar = document.getElementById('sizing-bar');
  const slider = document.getElementById('bet-slider');
  const input = document.getElementById('bet-input');

  const markRec = (btn, actions) => {
    btn.classList.toggle('gto-rec', Boolean(rec) && (actions.includes(rec) || actions.some((a) => mixed.has(a))));
  };

  btnFold.disabled = !legal.canFold;
  markRec(btnFold, ['fold']);

  if (legal.canCheck) {
    btnCheckCall.disabled = false;
    btnCheckCall.innerHTML = `過牌<span class="act-sub">Check <kbd>C</kbd></span>`;
    btnCheckCall.dataset.action = 'check';
    markRec(btnCheckCall, ['check']);
  } else {
    btnCheckCall.disabled = !legal.canCall;
    const allInCall = legal.callAmount >= (view.seats[view.heroSeatIndex]?.chips ?? 0);
    btnCheckCall.innerHTML = `跟注 ${fmt(legal.callAmount)}<span class="act-sub">${allInCall ? '全下跟注' : `${(legal.callAmount / bb).toFixed(1)} BB`} <kbd>C</kbd></span>`;
    btnCheckCall.dataset.action = 'call';
    markRec(btnCheckCall, ['call']);
  }

  const canAggress = legal.canBet || legal.canRaise;
  btnBetRaise.disabled = !canAggress;
  btnAllIn.disabled = !(canAggress || legal.canCall);
  btnAllIn.innerHTML = `全下 ${fmt(legal.maxBetOrRaiseTo || (view.seats[view.heroSeatIndex]?.chips ?? 0))}<span class="act-sub">All-In <kbd>A</kbd></span>`;
  markRec(btnAllIn, ['all-in']);
  sizingBar.classList.toggle('hidden', !canAggress);

  if (canAggress) {
    const presets = sizingPresets(view);
    const recSize = coach && snap?.recommendedSizing ? snap.recommendedSizing : null;
    const defaultTarget = recSize ?? presets[Math.min(1, presets.length - 1)]?.to ?? legal.minBetOrRaiseTo;
    const clampedDefault = Math.max(legal.minBetOrRaiseTo, Math.min(legal.maxBetOrRaiseTo, defaultTarget));
    slider.min = String(legal.minBetOrRaiseTo);
    slider.max = String(legal.maxBetOrRaiseTo);
    slider.step = String(Math.max(1, Math.floor(bb / 2)));
    input.min = slider.min;
    input.max = slider.max;

    document.getElementById('preset-chips').innerHTML = presets
      .map((p, i) => `<button class="preset-btn" data-to="${p.to}" title="${fmt(p.to)}（快捷鍵 ${i + 1}）">${p.label}</button>`)
      .join('');
    document.querySelectorAll('#preset-chips .preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => updateBetLabel(Number(btn.dataset.to)));
    });
    btnBetRaise.dataset.action = legal.canBet ? 'bet' : 'raise';
    markRec(btnBetRaise, ['bet', 'raise']);
    updateBetLabel(clampedDefault);
  } else {
    btnBetRaise.classList.remove('gto-rec');
    btnBetRaise.innerHTML = `加注<span class="act-sub">無法加注</span>`;
  }
}

function updateBetLabel(val) {
  if (!currentView) return;
  const legal = currentView.legalActions;
  const bb = Math.max(1, currentView.config.bigBlind);
  const clamped = Math.max(legal.minBetOrRaiseTo, Math.min(legal.maxBetOrRaiseTo, Math.round(val)));
  document.getElementById('bet-slider').value = String(clamped);
  document.getElementById('bet-input').value = String(clamped);
  const potFrac = currentView.street !== 'preflop' && currentView.pot > 0
    ? ` · ${Math.round(((clamped - currentView.currentBet) / (currentView.pot + legal.toCall)) * 100)}%池`
    : '';
  document.getElementById('bet-bb-label').textContent = `${(clamped / bb).toFixed(1)} BB${potFrac}`;
  document.querySelectorAll('#preset-chips .preset-btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.to) === clamped));
  const btn = document.getElementById('btn-bet-raise');
  const isAllIn = clamped >= legal.maxBetOrRaiseTo;
  const verb = isAllIn ? '全下' : legal.canBet ? '下注' : '加注到';
  btn.innerHTML = `${verb} ${fmt(clamped)}<span class="act-sub">${legal.canBet ? 'Bet' : 'Raise'} <kbd>R</kbd></span>`;
}

async function runAITurnsLoop() {
  if (aiLoopActive) return;
  aiLoopActive = true;
  try {
    while (currentView && currentView.handActive && currentView.isAiTurn) {
      aiThinkingSeatIndex = currentView.actingSeatIndex;
      renderPokerTable(currentView, aiThinkingSeatIndex);
      renderActionDock(currentView);

      const startedAt = Date.now();
      const prevStreet = currentView.street;
      // Seat timer: counts the seconds this player has been "thinking"
      const tick = setInterval(() => {
        const el = document.querySelector('.seat-thinking .think-secs');
        const s = Math.floor((Date.now() - startedAt) / 1000);
        if (el) el.textContent = s >= 1 ? `${s}s` : '';
      }, 250);
      let res;
      try {
        res = await api('/api/hand/step-ai', 'POST');
        // Reveal no sooner than the difficulty-based reaction time (slower harnesses are never cut short)
        await waitOrSkip((res.thinkMs ?? 0) - (Date.now() - startedAt));
      } finally {
        clearInterval(tick);
        skipWait = null;
      }
      aiThinkingSeatIndex = null;
      renderAll(res.state);
      if (!res.acted) break;
      if (res.state.street !== prevStreet && res.state.handActive) {
        const minMs = currentView.reaction?.minMs ?? 800;
        await sleep(Math.min(1300, Math.max(450, minMs * 0.8 + 350)));
      }
    }
  } catch (err) {
    aiThinkingSeatIndex = null;
    showToast(`AI 行動發生錯誤：${err.message}`);
  } finally {
    aiLoopActive = false;
  }
}

/** Re-fetch the authoritative server state (e.g. after an error or a server restart). */
async function resyncState() {
  try {
    renderAll(await api('/api/state'));
  } catch {
    // server unreachable — keep the last view
  }
}

async function dealNextHand() {
  if (busy || aiLoopActive) return;
  busy = true;
  try {
    document.getElementById('feedback-toast').classList.add('hidden');
    const view = await api('/api/hand/start', 'POST');
    renderAll(view);
  } catch (err) {
    showToast(err.message);
  } finally {
    busy = false;
  }
  await runAITurnsLoop();
}

async function submitHeroAction(action, amount) {
  if (busy || !currentView || !currentView.isHeroTurn) return;
  busy = true;
  try {
    const res = await api('/api/hand/action', 'POST', { action, amount });
    renderAll(res.state);
    showDecisionFeedback(res.audit);
  } catch (err) {
    showToast(err.message);
    await resyncState();
  } finally {
    busy = false;
  }
  await runAITurnsLoop();
}

async function openHarnessModal() {
  const modal = document.getElementById('harness-modal');
  modal.classList.remove('hidden');
  document.getElementById('harness-modal-body').innerHTML = '<div style="color:var(--text-2)">偵測本機 CLI 中…</div>';
  try {
    const harnessData = await api('/api/harnesses');
    renderHarnessModal(harnessData, currentView, {
      onTestHarness: async (provider) => api('/api/harnesses/test', 'POST', { provider }),
      onUpdateSeat: async (seatIndex, patch, quiet = false) => {
        const updated = await api('/api/seats/update', 'POST', { seatIndex, ...patch });
        renderAll(updated);
        if (!quiet) showToast('已更新座位 AI 設定');
        return updated;
      },
      onSaveOpenAIConfig: async (cfg) => {
        await api('/api/harnesses/openai-config', 'POST', cfg);
        showToast('已儲存 OpenAI-Compatible 端點設定');
      },
      onNotify: showToast,
    });
  } catch (err) {
    showToast(`無法讀取 Harness 狀態：${err.message}`);
  }
}

function openLearnModal() {
  const modal = document.getElementById('learn-modal');
  modal.classList.remove('hidden');
  renderLearnModal(currentView, async (scenarioId) => {
    modal.classList.add('hidden');
    if (aiLoopActive) return showToast('請等目前這手 AI 行動結束');
    try {
      const view = await api('/api/hand/scenario', 'POST', { scenarioId });
      renderAll(view);
      showToast('情境題已載入：參考右側數據做出你的決策');
      await runAITurnsLoop();
    } catch (err) {
      showToast(err.message);
    }
  });
}

async function newTable(mode) {
  if (aiLoopActive) return showToast('請等目前這手 AI 行動結束');
  const view = await api('/api/game/new', 'POST', { mode });
  document.getElementById('feedback-toast').classList.add('hidden');
  renderAll(view);
  await runAITurnsLoop();
}

function setupEventListeners() {
  const fourColor = localStorage.getItem('holdemlab.fourColor') !== '0';
  document.body.classList.toggle('four-color', fourColor);
  document.getElementById('four-color-toggle').checked = fourColor;
  document.getElementById('four-color-toggle').addEventListener('change', (e) => {
    document.body.classList.toggle('four-color', e.target.checked);
    localStorage.setItem('holdemlab.fourColor', e.target.checked ? '1' : '0');
  });

  // Reaction-time popover
  const reactionBtn = document.getElementById('btn-reaction');
  const reactionPop = document.getElementById('reaction-pop');
  const togglePop = (open) => {
    reactionPop.classList.toggle('hidden', !open);
    reactionBtn.setAttribute('aria-expanded', String(open));
  };
  reactionBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    togglePop(reactionPop.classList.contains('hidden'));
  });
  reactionPop.addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', () => togglePop(false));
  document.querySelectorAll('.rp-presets button').forEach((b) =>
    b.addEventListener('click', () => applyReaction(Number(b.dataset.min) * 1000, Number(b.dataset.max) * 1000)),
  );
  const onRangeInput = () => {
    const min = Number(document.getElementById('reaction-min').value);
    const max = Number(document.getElementById('reaction-max').value);
    if (Number.isFinite(min) && Number.isFinite(max)) applyReaction(Math.round(min * 1000), Math.round(max * 1000));
  };
  document.getElementById('reaction-min').addEventListener('change', onRangeInput);
  document.getElementById('reaction-max').addEventListener('change', onRangeInput);

  document.getElementById('coach-mode-toggle').addEventListener('change', async (e) => {
    const view = await api('/api/config/coach', 'POST', { enabled: e.target.checked });
    renderAll(view);
    showToast(e.target.checked ? '🎓 即時教學：開啟' : '🔥 實戰模式：提示隱藏，手牌結束後揭曉評分');
  });

  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await newTable(btn.dataset.mode);
      showToast(`已切換：${btn.textContent}`);
    });
  });

  document.getElementById('btn-new-table').addEventListener('click', async () => {
    await newTable(currentView?.config.mode ?? 'cash-6max');
    showToast('已重置牌桌籌碼與統計');
  });

  document.getElementById('btn-deal-hand').addEventListener('click', () => dealNextHand());
  document.getElementById('btn-open-harness').addEventListener('click', () => openHarnessModal());
  document.getElementById('btn-open-learn').addEventListener('click', () => openLearnModal());
  document.getElementById('btn-quick-scenario').addEventListener('click', () => openLearnModal());
  document.getElementById('feedback-toast').addEventListener('click', (e) => e.currentTarget.classList.add('hidden'));

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => document.getElementById(btn.dataset.closeModal).classList.add('hidden'));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bd) => {
    bd.addEventListener('click', (e) => {
      if (e.target === bd) bd.classList.add('hidden');
    });
  });

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab-pane').forEach((pane) => pane.classList.toggle('active', pane.id === `tab-${tab}`));
    });
  });

  document.getElementById('btn-fold').addEventListener('click', () => submitHeroAction('fold'));
  document.getElementById('btn-check-call').addEventListener('click', (e) => submitHeroAction(e.currentTarget.dataset.action || 'check'));
  document.getElementById('btn-bet-raise').addEventListener('click', (e) => {
    submitHeroAction(e.currentTarget.dataset.action || 'raise', Number(document.getElementById('bet-input').value));
  });
  document.getElementById('btn-all-in').addEventListener('click', () => submitHeroAction('all-in'));
  document.getElementById('bet-slider').addEventListener('input', (e) => updateBetLabel(Number(e.target.value)));
  document.getElementById('bet-input').addEventListener('change', (e) => updateBetLabel(Number(e.target.value)));

  // Keyboard: Space deal · F fold · C check/call · R bet/raise · A all-in · 1-5 presets · ↑/↓ ±1BB · Esc close
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop').forEach((m) => m.classList.add('hidden'));
      document.getElementById('reaction-pop').classList.add('hidden');
      return;
    }
    if (e.key === ' ' && skipWait && !['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) {
      e.preventDefault();
      skipWait();
      return;
    }
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName) && e.target.type !== 'range') return;
    if (document.querySelector('.modal-backdrop:not(.hidden)')) return;
    if (e.repeat) return;
    const v = currentView;
    if (!v) return;
    const k = e.key.toLowerCase();
    if (k === ' ' && !v.handActive) {
      e.preventDefault();
      dealNextHand();
      return;
    }
    if (!v.isHeroTurn) return;
    const legal = v.legalActions;
    if (k === 'f' && legal.canFold) submitHeroAction('fold');
    else if (k === 'c') submitHeroAction(legal.canCheck ? 'check' : 'call');
    else if (k === 'r' && (legal.canBet || legal.canRaise)) {
      submitHeroAction(legal.canBet ? 'bet' : 'raise', Number(document.getElementById('bet-input').value));
    } else if (k === 'a' && (legal.canBet || legal.canRaise || legal.canCall)) submitHeroAction('all-in');
    else if (/^[1-5]$/.test(k)) {
      const btn = document.querySelectorAll('#preset-chips .preset-btn')[Number(k) - 1];
      btn?.click();
    } else if (k === 'arrowup' || k === 'arrowdown') {
      e.preventDefault();
      const cur = Number(document.getElementById('bet-input').value);
      updateBetLabel(cur + (k === 'arrowup' ? 1 : -1) * v.config.bigBlind);
    }
  });
}

async function init() {
  setupEventListeners();
  try {
    let view = await api('/api/state');
    // Push the saved reaction range to the server (it keeps its own default otherwise)
    if (reaction && (reaction.minMs !== view.reaction?.minMs || reaction.maxMs !== view.reaction?.maxMs)) {
      view = await api('/api/config/reaction', 'POST', reaction);
    }
    reaction = view.reaction;
    renderAll(view);
    if (view.isAiTurn) await runAITurnsLoop();
  } catch (err) {
    showToast(`初始化失敗：${err.message}`);
  }
}

init();
