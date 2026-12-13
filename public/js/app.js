import {
  renderCoachTab,
  renderDeepCoachReviewHtml,
  renderHistoryTab,
  renderHudTab,
  renderRangeTab,
} from './analyticsPanel.js';
import { renderHarnessModal } from './harnessModal.js';
import { renderLearnModal } from './learnModal.js';
import { renderPokerTable } from './tableView.js';

let currentView = null;
let aiLoopActive = false;
let aiThinkingSeatIndex = null;
let toastTimer = null;

async function api(url, method = 'GET', body = null) {
  const opts = {
    method,
    headers: { 'Content-Type': 'application/json' },
  };
  if (body !== null) opts.body = JSON.stringify(body);
  const res = await fetch(url, opts);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

function renderAll(view) {
  currentView = view;

  // Sync mode switcher & coach toggle
  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === view.config.mode);
  });
  document.getElementById('coach-mode-toggle').checked = Boolean(view.config.coachMode);

  // Render Poker Table
  renderPokerTable(view, aiThinkingSeatIndex);

  // Bind exit scenario button if present
  document.getElementById('btn-exit-scenario')?.addEventListener('click', () => dealNextHand());

  // Render Action Dock
  renderActionDock(view);

  // Render Right-Side Analytics Tabs
  renderCoachTab(view);
  renderRangeTab(view);
  renderHudTab(view);
  renderHistoryTab(view);

  // Bind deep coach review button when present
  document.getElementById('btn-run-deep-coach')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    const handNumber = Number(btn.dataset.hand);
    const provider = document.getElementById('coach-provider-select')?.value || 'builtin-gto';
    const out = document.getElementById('deep-coach-output');
    btn.disabled = true;
    out.innerHTML = `<div style="color:var(--gold); font-size:12.5px;">🤖 正在請 ${provider} 撰寫專業復盤報告...</div>`;
    try {
      const review = await api('/api/coach/review', 'POST', { handNumber, provider });
      out.innerHTML = renderDeepCoachReviewHtml(review);
    } catch (err) {
      out.innerHTML = `<div style="color:var(--rose); font-size:12px;">復盤失敗：${err.message}</div>`;
    } finally {
      btn.disabled = false;
    }
  });
}

function renderActionDock(view) {
  const idleEl = document.getElementById('dock-idle');
  const ctrlEl = document.getElementById('dock-controls');
  const statusText = document.getElementById('ai-status-text');
  const dealBtn = document.getElementById('btn-deal-hand');

  if (!view.handActive) {
    idleEl.classList.remove('hidden');
    ctrlEl.classList.add('hidden');
    dealBtn.disabled = false;
    dealBtn.innerHTML = view.handNumber === 0 ? '開始發牌 <kbd>Space</kbd>' : '發下一手牌 <kbd>Space</kbd>';
    statusText.textContent = view.handNumber === 0 ? '準備就緒，點擊開始對戰' : '本手已結算 · 可查看右側 EV 復盤';
    return;
  }

  if (!view.isHeroTurn) {
    idleEl.classList.remove('hidden');
    ctrlEl.classList.add('hidden');
    dealBtn.disabled = true;
    const acting = view.seats[view.actingSeatIndex];
    statusText.textContent = acting
      ? `⏳ 等待 ${acting.name} (${acting.aiConfig?.provider ?? 'AI'}) 決策中...`
      : '牌局推進中...';
    return;
  }

  // Hero's Turn!
  idleEl.classList.add('hidden');
  ctrlEl.classList.remove('hidden');

  const legal = view.legalActions;
  const bb = Math.max(1, view.config.bigBlind);
  const rec = view.config.coachMode ? view.coachSnapshot?.recommendedAction : null;

  const btnFold = document.getElementById('btn-fold');
  const btnCheckCall = document.getElementById('btn-check-call');
  const btnBetRaise = document.getElementById('btn-bet-raise');
  const btnAllIn = document.getElementById('btn-all-in');
  const sizingBar = document.getElementById('sizing-bar');
  const slider = document.getElementById('bet-slider');
  const input = document.getElementById('bet-input');
  const bbLabel = document.getElementById('bet-bb-label');

  btnFold.disabled = !legal.canFold;
  btnFold.classList.toggle('gto-rec', rec === 'fold');

  if (legal.canCheck) {
    btnCheckCall.disabled = false;
    btnCheckCall.innerHTML = '過牌 Check <kbd>C</kbd>';
    btnCheckCall.dataset.action = 'check';
    btnCheckCall.classList.toggle('gto-rec', rec === 'check');
  } else {
    btnCheckCall.disabled = !legal.canCall;
    btnCheckCall.innerHTML = `跟注 Call ${legal.callAmount} <kbd>C</kbd>`;
    btnCheckCall.dataset.action = 'call';
    btnCheckCall.classList.toggle('gto-rec', rec === 'call');
  }

  const canAggress = legal.canBet || legal.canRaise;
  btnBetRaise.disabled = !canAggress;
  btnAllIn.disabled = !(canAggress || legal.canCall);
  sizingBar.classList.toggle('hidden', !canAggress);

  if (canAggress) {
    const defaultTarget =
      view.config.coachMode && view.coachSnapshot?.recommendedSizing
        ? view.coachSnapshot.recommendedSizing
        : legal.minBetOrRaiseTo;
    const clampedDefault = Math.max(
      legal.minBetOrRaiseTo,
      Math.min(legal.maxBetOrRaiseTo, defaultTarget),
    );
    slider.min = String(legal.minBetOrRaiseTo);
    slider.max = String(legal.maxBetOrRaiseTo);
    slider.step = String(Math.max(1, Math.floor(bb / 2)));
    slider.value = String(clampedDefault);
    input.min = slider.min;
    input.max = slider.max;
    input.value = String(clampedDefault);
    bbLabel.textContent = `${(clampedDefault / bb).toFixed(1)} BB`;

    const verb = legal.canBet ? '下注 Bet' : '加注 Raise';
    btnBetRaise.dataset.action = legal.canBet ? 'bet' : 'raise';
    btnBetRaise.innerHTML = `${verb} ${clampedDefault} <kbd>R</kbd>`;
    btnBetRaise.classList.toggle('gto-rec', rec === 'bet' || rec === 'raise');
  } else {
    btnBetRaise.classList.remove('gto-rec');
  }
}

function updateBetLabel(val) {
  if (!currentView) return;
  const legal = currentView.legalActions;
  const bb = Math.max(1, currentView.config.bigBlind);
  const clamped = Math.max(legal.minBetOrRaiseTo, Math.min(legal.maxBetOrRaiseTo, Math.round(val)));
  document.getElementById('bet-slider').value = String(clamped);
  document.getElementById('bet-input').value = String(clamped);
  document.getElementById('bet-bb-label').textContent = `${(clamped / bb).toFixed(1)} BB`;
  const btn = document.getElementById('btn-bet-raise');
  const verb = legal.canBet ? '下注 Bet' : '加注 Raise';
  btn.innerHTML = `${verb} ${clamped} <kbd>R</kbd>`;
}

async function runAITurnsLoop() {
  if (aiLoopActive) return;
  aiLoopActive = true;
  try {
    while (currentView && currentView.handActive && currentView.isAiTurn) {
      aiThinkingSeatIndex = currentView.actingSeatIndex;
      renderPokerTable(currentView, aiThinkingSeatIndex);
      renderActionDock(currentView);

      // Slight human-readable pacing for fast builtin-gto turns
      const actingSeat = currentView.seats[aiThinkingSeatIndex];
      if (actingSeat?.aiConfig?.provider === 'builtin-gto') {
        await new Promise((r) => setTimeout(r, 340));
      }

      const res = await api('/api/hand/step-ai', 'POST');
      aiThinkingSeatIndex = null;
      renderAll(res.state);
      if (!res.acted) break;
    }
  } catch (err) {
    aiThinkingSeatIndex = null;
    showToast(`AI 行動發生錯誤：${err.message}`);
  } finally {
    aiLoopActive = false;
  }
}

async function dealNextHand() {
  try {
    const view = await api('/api/hand/start', 'POST');
    renderAll(view);
    await runAITurnsLoop();
  } catch (err) {
    showToast(err.message);
  }
}

async function submitHeroAction(action, amount) {
  if (!currentView || !currentView.isHeroTurn) return;
  try {
    const res = await api('/api/hand/action', 'POST', { action, amount });
    renderAll(res.state);
    await runAITurnsLoop();
  } catch (err) {
    showToast(err.message);
  }
}

async function openHarnessModal() {
  const modal = document.getElementById('harness-modal');
  modal.classList.remove('hidden');
  try {
    const harnessData = await api('/api/harnesses');
    renderHarnessModal(harnessData, currentView, {
      onTestHarness: async (provider) => api('/api/harnesses/test', 'POST', { provider }),
      onUpdateSeat: async (seatIndex, patch) => {
        const updated = await api('/api/seats/update', 'POST', { seatIndex, ...patch });
        renderAll(updated);
        showToast('已更新座位 AI 設定！');
      },
      onSaveOpenAIConfig: async (cfg) => {
        await api('/api/harnesses/openai-config', 'POST', cfg);
        showToast('已儲存 OpenAI-Compatible 端點設定！');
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
    try {
      const view = await api('/api/hand/scenario', 'POST', { scenarioId });
      renderAll(view);
      showToast('已載入實戰情境題！請結合右側數據做出決策');
      await runAITurnsLoop();
    } catch (err) {
      showToast(err.message);
    }
  });
}

function setupEventListeners() {
  // Four-color deck default ON
  document.body.classList.add('four-color');
  document.getElementById('four-color-toggle').addEventListener('change', (e) => {
    document.body.classList.toggle('four-color', e.target.checked);
  });

  // Coach mode toggle
  document.getElementById('coach-mode-toggle').addEventListener('change', async (e) => {
    const view = await api('/api/config/coach', 'POST', { enabled: e.target.checked });
    renderAll(view);
    showToast(e.target.checked ? '🎓 已開啟即時教學模式' : '🔥 已切換至實戰隱藏提示模式');
  });

  // Mode switcher
  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const mode = btn.dataset.mode;
      const view = await api('/api/game/new', 'POST', { mode });
      renderAll(view);
      showToast(`已切換模式：${btn.textContent}`);
      await runAITurnsLoop();
    });
  });

  // Reset table
  document.getElementById('btn-new-table').addEventListener('click', async () => {
    const mode = currentView?.config.mode ?? 'cash-6max';
    const view = await api('/api/game/new', 'POST', { mode });
    renderAll(view);
    showToast('已重置牌桌籌碼與統計數據');
    await runAITurnsLoop();
  });

  // Deal / Scenarios / Modals
  document.getElementById('btn-deal-hand').addEventListener('click', () => dealNextHand());
  document.getElementById('btn-open-harness').addEventListener('click', () => openHarnessModal());
  document.getElementById('btn-open-learn').addEventListener('click', () => openLearnModal());
  document.getElementById('btn-quick-scenario').addEventListener('click', () => openLearnModal());

  // Close modal buttons & backdrop click
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.dataset.closeModal).classList.add('hidden');
    });
  });
  document.querySelectorAll('.modal-backdrop').forEach((bd) => {
    bd.addEventListener('click', (e) => {
      if (e.target === bd) bd.classList.add('hidden');
    });
  });

  // Right-side Tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab-pane').forEach((pane) => {
        pane.classList.toggle('active', pane.id === `tab-${tab}`);
      });
    });
  });

  // Hero Action Buttons
  document.getElementById('btn-fold').addEventListener('click', () => submitHeroAction('fold'));
  document.getElementById('btn-check-call').addEventListener('click', (e) => {
    submitHeroAction(e.currentTarget.dataset.action || 'check');
  });
  document.getElementById('btn-bet-raise').addEventListener('click', (e) => {
    const amt = Number(document.getElementById('bet-input').value);
    submitHeroAction(e.currentTarget.dataset.action || 'raise', amt);
  });
  document.getElementById('btn-all-in').addEventListener('click', () => submitHeroAction('all-in'));

  // Bet slider + input + presets
  document.getElementById('bet-slider').addEventListener('input', (e) => {
    updateBetLabel(Number(e.target.value));
  });
  document.getElementById('bet-input').addEventListener('change', (e) => {
    updateBetLabel(Number(e.target.value));
  });
  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!currentView) return;
      const legal = currentView.legalActions;
      const frac = btn.dataset.frac ? Number(btn.dataset.frac) : null;
      const mult = btn.dataset.mult ? Number(btn.dataset.mult) : null;
      let target = legal.minBetOrRaiseTo;
      if (frac !== null) {
        const basePot = currentView.pot + legal.toCall;
        target = currentView.currentBet + Math.round(basePot * frac);
      } else if (mult !== null) {
        target = Math.round(Math.max(currentView.config.bigBlind, currentView.currentBet) * mult);
      }
      updateBetLabel(target);
    });
  });

  // Keyboard Shortcuts (F / C / R / Space)
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') {
      return;
    }
    if (!document.getElementById('harness-modal').classList.contains('hidden')) return;
    if (!document.getElementById('learn-modal').classList.contains('hidden')) return;

    const k = e.key.toLowerCase();
    if (k === ' ' && currentView && !currentView.handActive) {
      e.preventDefault();
      dealNextHand();
    } else if (k === 'f' && currentView?.isHeroTurn && currentView.legalActions.canFold) {
      submitHeroAction('fold');
    } else if (k === 'c' && currentView?.isHeroTurn) {
      submitHeroAction(currentView.legalActions.canCheck ? 'check' : 'call');
    } else if (k === 'r' && currentView?.isHeroTurn) {
      const legal = currentView.legalActions;
      if (legal.canBet || legal.canRaise) {
        const amt = Number(document.getElementById('bet-input').value);
        submitHeroAction(legal.canBet ? 'bet' : 'raise', amt);
      }
    }
  });
}

async function init() {
  setupEventListeners();
  try {
    const view = await api('/api/state');
    renderAll(view);
    if (view.isAiTurn) {
      await runAITurnsLoop();
    }
  } catch (err) {
    showToast(`初始化失敗：${err.message}`);
  }
}

init();
