const SUIT_SYMBOLS = { s: '♠', h: '♥', d: '♦', c: '♣' };
const RANK_TEXT = {
  2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9',
  10: '10', 11: 'J', 12: 'Q', 13: 'K', 14: 'A',
};

export function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function renderCardHtml(card, small = false) {
  if (!card) {
    return `<div class="playing-card back ${small ? 'sm' : ''}"></div>`;
  }
  const sym = SUIT_SYMBOLS[card.suit] ?? card.suit;
  const rank = RANK_TEXT[card.rank] ?? card.rank;
  return `
    <div class="playing-card suit-${card.suit} ${small ? 'sm' : ''}" title="${card.code}">
      <div class="card-corner">
        <span class="card-rank">${rank}</span>
        <span class="card-suit-small">${sym}</span>
      </div>
      <span class="card-suit-center">${sym}</span>
    </div>
  `;
}

// Clean radial coordinates (% left, % top) around the oval felt.
// Seat 0 (Hero) is always anchored bottom-center.
const SEAT_POSITIONS_6 = [
  { left: 50, top: 96 }, // Seat 0 (Hero - Bottom Center)
  { left: 8, top: 72 },  // Seat 1 (Bottom Left)
  { left: 10, top: 20 }, // Seat 2 (Top Left)
  { left: 50, top: 4 },  // Seat 3 (Top Center)
  { left: 90, top: 20 }, // Seat 4 (Top Right)
  { left: 92, top: 72 }, // Seat 5 (Bottom Right)
];

const SEAT_POSITIONS_2 = [
  { left: 50, top: 96 }, // Hero
  { left: 50, top: 4 },  // Villain
];

const PROVIDER_SHORT = {
  'builtin-gto': 'GTO',
  agy: 'AGY',
  claude: 'CLAUDE',
  codex: 'CODEX',
  'openai-compat': 'API',
};

export function renderPokerTable(view, aiThinkingSeatIndex) {
  const bb = Math.max(1, view.config.bigBlind);

  // Top metadata pill
  const metaPill = document.getElementById('table-meta-pill');
  const anteTxt = view.config.ante > 0 ? ` · Ante ${view.config.ante}` : '';
  const lvlTxt = view.config.mode === 'sng-6max' ? ` · Lv.${view.blindLevel}` : '';
  metaPill.textContent = `Hand #${view.handNumber} · Blinds ${view.config.smallBlind}/${view.config.bigBlind}${anteTxt}${lvlTxt}`;

  // Scenario banner
  const scenBanner = document.getElementById('scenario-banner');
  if (view.activeScenarioTitle) {
    scenBanner.classList.remove('hidden');
    scenBanner.innerHTML = `
      <span>🎯 <strong>情境訓練模式：</strong>${escapeHtml(view.activeScenarioTitle)}</span>
      <button class="small-btn" id="btn-exit-scenario">回到一般發牌</button>
    `;
  } else {
    scenBanner.classList.add('hidden');
    scenBanner.innerHTML = '';
  }

  // Street & Pot
  const streetBadge = document.getElementById('street-badge');
  streetBadge.textContent = view.handNumber === 0 ? 'READY' : view.street.toUpperCase();

  const potDisplay = document.getElementById('pot-display');
  const potBb = (view.pot / bb).toFixed(1);
  const sidePotCount = view.pots.length > 1 ? ` · 含 ${view.pots.length - 1} 個邊池` : '';
  potDisplay.textContent = `底池 ${view.pot} (${potBb} BB)${sidePotCount}`;

  // Community Board
  const boardEl = document.getElementById('board-cards');
  const slots = [];
  for (let i = 0; i < 5; i++) {
    if (view.board[i]) {
      slots.push(renderCardHtml(view.board[i], false));
    } else {
      slots.push('<div class="card-slot"></div>');
    }
  }
  boardEl.innerHTML = slots.join('');

  // Winner Banner
  const winnerBanner = document.getElementById('winner-banner');
  if (!view.handActive && view.winners.length > 0) {
    winnerBanner.classList.remove('hidden');
    const lines = view.winners.map((w) => {
      const desc = w.wonByFold
        ? '對手全數棄牌獲勝'
        : w.handEval?.descriptionZh ?? '攤牌獲勝';
      return `🏆 <strong>${escapeHtml(w.playerName)}</strong> 贏得 <strong>${w.amount}</strong> 籌碼（${escapeHtml(desc)}）`;
    });
    winnerBanner.innerHTML = lines.join('<br/>');
  } else {
    winnerBanner.classList.add('hidden');
    winnerBanner.innerHTML = '';
  }

  // Seats Layer
  const seatsLayer = document.getElementById('seats-layer');
  const winnerSeats = new Set(view.winners.map((w) => w.seatIndex));
  const coords = view.seats.length === 2 ? SEAT_POSITIONS_2 : SEAT_POSITIONS_6;

  seatsLayer.innerHTML = view.seats
    .map((seat, idx) => {
      const pos = coords[idx] ?? { left: 50, top: 50 };
      const isActing = view.handActive && view.actingSeatIndex === seat.seatIndex;
      const isThinking = aiThinkingSeatIndex === seat.seatIndex;
      const isWinner = !view.handActive && winnerSeats.has(seat.seatIndex);
      const isDealer = view.handNumber > 0 && view.dealerSeatIndex === seat.seatIndex;

      let cardsHtml = '';
      if (seat.holeCards.length === 2) {
        cardsHtml =
          renderCardHtml(seat.holeCards[0], !seat.isHuman) +
          renderCardHtml(seat.holeCards[1], !seat.isHuman);
      } else if (seat.cardsHidden) {
        cardsHtml = renderCardHtml(null, true) + renderCardHtml(null, true);
      }

      const providerKey = seat.aiConfig?.provider ?? 'builtin-gto';
      const providerBadge = seat.isHuman
        ? '<span class="provider-pill p-builtin-gto">HERO</span>'
        : `<span class="provider-pill p-${providerKey}">${PROVIDER_SHORT[providerKey] ?? providerKey}</span>`;

      const hudMini =
        seat.hud.handsPlayed > 0
          ? `VPIP ${seat.hud.vpip}% · PFR ${seat.hud.pfr}%`
          : seat.isHuman
            ? '等待統計'
            : seat.aiConfig?.persona ?? '';

      const talkBubble =
        seat.lastThought?.tableTalk
          ? `<div class="seat-talk">「${escapeHtml(seat.lastThought.tableTalk)}」</div>`
          : '';

      const actionTag = isThinking
        ? `<div class="seat-thinking">🤖 ${PROVIDER_SHORT[providerKey] ?? 'AI'} 思考中...</div>`
        : seat.lastAction
          ? `<div class="seat-action-pill">${escapeHtml(seat.lastAction)}${seat.streetBet > 0 ? ` · ${seat.streetBet}` : ''}</div>`
          : '';

      return `
        <div class="seat-node ${seat.isHuman ? 'is-hero' : ''} ${seat.folded ? 'folded' : ''} ${isActing ? 'is-acting' : ''} ${isWinner ? 'is-winner' : ''}"
             style="left:${pos.left}%; top:${pos.top}%;">
          ${talkBubble}
          <div class="seat-cards">${cardsHtml}</div>
          <div class="seat-card-box">
            ${isDealer ? '<div class="dealer-chip" title="Dealer Button">D</div>' : ''}
            <div class="seat-header">
              <span class="seat-name" title="${escapeHtml(seat.name)}">${escapeHtml(seat.name)}</span>
              <span class="pos-badge pos-${seat.position}">${seat.position}</span>
            </div>
            <div class="seat-stack-row">
              <span class="seat-chips">${seat.chips}</span>
              <span class="seat-bb">${(seat.chips / bb).toFixed(1)} BB</span>
            </div>
            <div class="seat-meta-row">
              ${providerBadge}
              <span>${escapeHtml(hudMini)}</span>
            </div>
          </div>
          ${actionTag}
        </div>
      `;
    })
    .join('');
}
