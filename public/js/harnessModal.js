import { escapeHtml } from './tableView.js';

export function renderHarnessModal(harnessData, view, callbacks) {
  const body = document.getElementById('harness-modal-body');
  const { harnesses, openaiCompat } = harnessData;

  const cardsHtml = harnesses
    .map(
      (h) => `
    <div class="harness-card">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <strong>
          <span class="status-dot ${h.installed ? 'ok' : 'missing'}"></span>
          ${escapeHtml(h.label)}
        </strong>
        <span class="code-pill">${h.installed ? '已偵測' : '未安裝'}</span>
      </div>
      <div style="font-size:11.5px; color:var(--text-muted);">${escapeHtml(h.notesZh)}</div>
      <div style="font-size:11.5px;">
        驗證方式：<strong>${escapeHtml(h.authMethod)}</strong><br/>
        登入指令：<span class="code-pill">${escapeHtml(h.loginCommand)}</span>
      </div>
      <div style="display:flex; gap:6px; align-items:center; margin-top:auto; padding-top:4px;">
        <button class="small-btn btn-test-harness" data-provider="${h.provider}" ${h.installed ? '' : 'disabled'}>
          ⚡ 測試 OAuth 連線
        </button>
        <span class="ping-result" id="ping-${h.provider}" style="font-size:11px; color:var(--text-muted);"></span>
      </div>
    </div>
  `,
    )
    .join('');

  const aiSeats = view.seats.filter((s) => !s.isHuman);
  const seatRows = aiSeats
    .map((s) => {
      const prov = s.aiConfig?.provider ?? 'builtin-gto';
      const pers = s.aiConfig?.persona ?? 'gto-pro';
      const effort = s.aiConfig?.effort ?? 'low';
      const model = s.aiConfig?.model ?? '';

      const personaOpts = view.personas
        .map(
          (p) =>
            `<option value="${p.id}" ${p.id === pers ? 'selected' : ''}>${escapeHtml(p.nameZh)}</option>`,
        )
        .join('');

      return `
        <tr data-seat-index="${s.seatIndex}">
          <td><input class="seat-name-input" value="${escapeHtml(s.name)}" style="width:140px;" /></td>
          <td>
            <select class="seat-provider-select">
              <option value="builtin-gto" ${prov === 'builtin-gto' ? 'selected' : ''}>內建引擎（即時）</option>
              <option value="agy" ${prov === 'agy' ? 'selected' : ''}>Antigravity (agy OAuth)</option>
              <option value="claude" ${prov === 'claude' ? 'selected' : ''}>Claude Code (claude OAuth)</option>
              <option value="codex" ${prov === 'codex' ? 'selected' : ''}>Codex CLI (codex OAuth)</option>
              <option value="openai-compat" ${prov === 'openai-compat' ? 'selected' : ''}>OpenAI-Compat / Ollama</option>
            </select>
          </td>
          <td><select class="seat-persona-select">${personaOpts}</select></td>
          <td>
            <select class="seat-effort-select">
              <option value="low" ${effort === 'low' ? 'selected' : ''}>low (快)</option>
              <option value="medium" ${effort === 'medium' ? 'selected' : ''}>medium</option>
              <option value="high" ${effort === 'high' ? 'selected' : ''}>high (深思)</option>
            </select>
          </td>
          <td><input class="seat-model-input" value="${escapeHtml(model)}" placeholder="預設模型" style="width:110px;" /></td>
          <td><button class="small-btn primary btn-save-seat">套用</button></td>
        </tr>
      `;
    })
    .join('');

  body.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
      <div style="font-size:12.5px; color:var(--text-muted);">
        💡 <strong>安全隔離設計：</strong>所有外部 Agent Harness 皆只會收到<strong>自己的兩張底牌 + 公開牌面與歷史</strong>，絕不洩漏你的底牌。
      </div>
      <div style="display:flex; gap:6px; flex-wrap:wrap;">
        <button id="btn-preset-all-harnesses" class="small-btn primary">⚡ 一鍵讓 Claude / Codex / AGY 上桌</button>
        <button id="btn-preset-all-gto" class="small-btn">全部改回內建引擎</button>
      </div>
    </div>

    <div class="harness-grid">${cardsHtml}</div>

    <div class="card-box">
      <h3>🪑 牌桌 AI 座位配置 (各座位可獨立指定不同 Agent Harness 與真人牌風)</h3>
      <table class="seat-config-table">
        <thead>
          <tr><th>座位名稱</th><th>AI Harness 引擎</th><th>真人模擬牌風</th><th>思考深度</th><th>模型覆寫</th><th>儲存</th></tr>
        </thead>
        <tbody>${seatRows}</tbody>
      </table>
    </div>

    <div class="card-box">
      <h3>🌐 OpenAI-Compatible / 本機 Ollama 端點設定（選用）</h3>
      <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
        <input id="oai-base-url" class="form-input" style="min-width:240px;" value="${escapeHtml(openaiCompat.baseUrl)}" placeholder="http://127.0.0.1:11434/v1" />
        <input id="oai-model" class="form-input" style="min-width:150px;" value="${escapeHtml(openaiCompat.model)}" placeholder="qwen2.5:14b" />
        <input id="oai-api-key" class="form-input" type="password" style="min-width:160px;" placeholder="API Key（本機 Ollama 可留空）" />
        <button id="btn-save-oai" class="small-btn">儲存端點</button>
      </div>
    </div>
  `;

  // Bind test buttons
  body.querySelectorAll('.btn-test-harness').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const provider = btn.dataset.provider;
      const out = document.getElementById(`ping-${provider}`);
      out.textContent = '連線測試中...';
      out.style.color = 'var(--gold)';
      const res = await callbacks.onTestHarness(provider);
      out.textContent = res.ok ? `✓ ${res.latencyMs}ms · ${res.message}` : `✕ ${res.message}`;
      out.style.color = res.ok ? 'var(--emerald)' : 'var(--rose)';
    });
  });

  // Bind per-seat save buttons
  body.querySelectorAll('.btn-save-seat').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const row = btn.closest('tr');
      const seatIndex = Number(row.dataset.seatIndex);
      await callbacks.onUpdateSeat(seatIndex, {
        name: row.querySelector('.seat-name-input').value,
        provider: row.querySelector('.seat-provider-select').value,
        persona: row.querySelector('.seat-persona-select').value,
        effort: row.querySelector('.seat-effort-select').value,
        model: row.querySelector('.seat-model-input').value,
      });
    });
  });

  // Preset: assign claude / codex / agy across the table
  document.getElementById('btn-preset-all-harnesses')?.addEventListener('click', async () => {
    const installedMap = Object.fromEntries(harnesses.map((h) => [h.provider, h.installed]));
    const picks = ['claude', 'codex', 'agy'].filter((p) => installedMap[p]);
    if (picks.length === 0) {
      callbacks.onNotify('未偵測到 agy / claude / codex CLI，請先於終端安裝並登入。');
      return;
    }
    const LABEL = { claude: 'Claude', codex: 'Codex', agy: 'AGY' };
    for (let i = 0; i < aiSeats.length; i++) {
      const seat = aiSeats[i];
      // Real harnesses on the first seats; the rest stay on the instant built-in engine so hands keep moving
      const prov = i < picks.length ? picks[i] : 'builtin-gto';
      const personaId = seat.aiConfig?.persona ?? 'gto-pro';
      const personaZh = (view.personas.find((p) => p.id === personaId)?.nameZh ?? '').split(' (')[0];
      const patch = { provider: prov };
      if (prov !== 'builtin-gto') patch.name = `${LABEL[prov]} · ${personaZh}`;
      await callbacks.onUpdateSeat(seat.seatIndex, patch, true);
    }
    callbacks.onNotify(`已讓 ${picks.map((p) => LABEL[p]).join(' / ')} 上桌！外部 AI 每次決策約需 5–30 秒。`);
  });

  document.getElementById('btn-preset-all-gto')?.addEventListener('click', async () => {
    for (const seat of aiSeats) {
      await callbacks.onUpdateSeat(seat.seatIndex, { provider: 'builtin-gto' }, true);
    }
    callbacks.onNotify('全部 AI 座位已切換至內建高速 GTO 引擎！');
  });

  document.getElementById('btn-save-oai')?.addEventListener('click', async () => {
    await callbacks.onSaveOpenAIConfig({
      baseUrl: document.getElementById('oai-base-url').value,
      model: document.getElementById('oai-model').value,
      apiKey: document.getElementById('oai-api-key').value,
    });
  });
}
