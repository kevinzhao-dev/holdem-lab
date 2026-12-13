const SUIT_SYMBOLS = { s: '♠', h: '♥', d: '♦', c: '♣' };
const RANK_TEXT = {
  2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9',
  10: '10', 11: 'J', 12: 'Q', 13: 'K', 14: 'A',
};

export const PERSONA_META = {
  'gto-pro': { icon: '🧠', hue: 205, label: 'GTO' },
  'tag-reg': { icon: '🎯', hue: 150, label: 'TAG' },
  'lag-crusher': { icon: '🔥', hue: 18, label: 'LAG' },
  'calling-station': { icon: '🐟', hue: 190, label: '跟注站' },
  'nit-rock': { icon: '🪨', hue: 260, label: '緊弱' },
  maniac: { icon: '🌪️', hue: 330, label: '瘋狂' },
};

export const PROVIDER_SHORT = {
  'builtin-gto': '內建',
  agy: 'AGY',
  claude: 'CLAUDE',
  codex: 'CODEX',
  'openai-compat': 'API',
};

export function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function fmt(n) {
  return Number(n ?? 0).toLocaleString('en-US');
}

export function renderCardHtml(card, size = '', extraClass = '') {
  const sizeClass = size === true ? 'sm' : size || '';
  if (!card) {
    return `<div class="playing-card back ${sizeClass} ${extraClass}"></div>`;
  }
  const sym = SUIT_SYMBOLS[card.suit] ?? card.suit;
  const rank = RANK_TEXT[card.rank] ?? card.rank;
  return `
    <div class="playing-card suit-${card.suit} ${sizeClass} ${extraClass}" title="${card.code}">
      <div class="card-corner"><span class="card-rank">${rank}</span><span class="card-suit-small">${sym}</span></div>
      <span class="card-suit-center">${sym}</span>
    </div>`;
}

/** Inline text card, e.g. for history lists: A♠ */
export function miniCard(code) {
  if (!code) return '';
  const r = code[0] === 'T' ? '10' : code[0];
  const s = code[1];
  return `<span class="mini-card s-${s}">${r}${SUIT_SYMBOLS[s] ?? s}</span>`;
}

// Seat anchor angles (degrees, screen coords: 0 = right, 90 = bottom). Seat order is clockwise.
const ANGLES_6 = [90, 150, 210, 270, 330, 30];
const ANGLES_2 = [90, 270];

function polar(angleDeg, rx, ry, cx = 50, cy = 49) {
  const a = (angleDeg * Math.PI) / 180;
  return { left: cx + rx * Math.cos(a), top: cy + ry * Math.sin(a) };
}

function actionClass(lastAction) {
  if (!lastAction) return '';
  const a = lastAction.toLowerCase();
  if (a.startsWith('fold')) return 'act-fold';
  if (a.startsWith('check')) return 'act-check';
  if (a.startsWith('call')) return 'act-call';
  if (a.startsWith('all-in')) return 'act-allin';
  if (a.startsWith('bet')) return 'act-bet';
  if (a.startsWith('raise')) return 'act-raise';
  return 'act-blind';
}

const ACTION_LABEL_ZH = {
  fold: '棄牌',
  check: '過牌',
  call: '跟注',
  bet: '下注',
  raise: '加注到',
  'all-in': '全下',
  sb: '小盲',
  bb: '大盲',
};

function localizeAction(lastAction) {
  if (!lastAction) return '';
  const [verb, ...rest] = lastAction.split(' ');
  const zh = ACTION_LABEL_ZH[verb.toLowerCase()] ?? verb;
  return `${zh}${rest.length ? ` ${fmt(rest.join(' '))}` : ''}`;
}

const ACT_VERB_ZH = { fold: '棄牌', check: '過牌', call: '跟注', bet: '下注', raise: '加注到', 'all-in': '全下' };
const STREET_ZH = { preflop: '翻牌前', flop: '翻牌', turn: '轉牌', river: '河牌', showdown: '攤牌' };

/** "跟注 38" / "加注到 114" / "全下 965" from an ActionRecord. */
export function describeAction(a) {
  const amt = a.type === 'call' ? a.amount : ['bet', 'raise', 'all-in'].includes(a.type) ? a.totalStreetBet : 0;
  return `${ACT_VERB_ZH[a.type] ?? a.type}${amt ? ` ${fmt(amt)}` : ''}`;
}

const shortName = (name) => String(name ?? '').split(' · ')[0];

let lastLatestKey = '';

/** One-line running log of this hand's actions (strip under the table), newest on the right. */
function renderActionLog(view, latestFresh) {
  const el = document.getElementById('action-log');
  if (!el) return;
  if (view.handNumber === 0 || view.actions.length === 0) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }
  const items = [];
  let street = null;
  view.actions.forEach((a, i) => {
    if (a.street !== street) {
      street = a.street;
      items.push(`<span class="log-street">${STREET_ZH[a.street] ?? a.street}</span>`);
    }
    const isLatest = i === view.actions.length - 1;
    const hero = a.seatIndex === view.heroSeatIndex;
    items.push(
      `<span class="log-row ${isLatest ? 'latest' : ''} ${isLatest && latestFresh ? 'fresh' : ''}">` +
        `<span class="log-pos">${a.position}</span>` +
        `<span class="log-name ${hero ? 'hero' : ''}">${escapeHtml(hero ? '你' : shortName(a.playerName))}</span>` +
        `<span class="log-act ${actionClass(a.type)}">${escapeHtml(describeAction(a))}</span>` +
        `</span>`,
    );
  });
  el.classList.remove('hidden');
  el.innerHTML = `<span class="log-title">本手行動</span><div class="log-track">${items.join('')}</div>`;
  const track = el.querySelector('.log-track');
  track.scrollLeft = track.scrollWidth;
}

function chipStackHtml(amount, bb) {
  const ratio = amount / Math.max(1, bb);
  const colors = ratio >= 50 ? ['c100', 'c500', 'c500'] : ratio >= 10 ? ['c25', 'c100', 'c100'] : ratio >= 3 ? ['c5', 'c25'] : ratio >= 1 ? ['c5'] : ['c1'];
  return `<span class="chip-stack">${colors
    .map((c, i) => `<span class="chip ${c}" style="top:${-i * 3}px"></span>`)
    .join('')}</span>`;
}

// Animation bookkeeping: only animate cards that are new since the last render.
let lastHandKey = '';
let lastBoardLen = 0;
let lastHeroDealt = '';

export function renderPokerTable(view, aiThinkingSeatIndex) {
  const bb = Math.max(1, view.config.bigBlind);
  const handKey = `${view.sessionId}:${view.handNumber}:${view.activeScenarioId ?? ''}`;
  const newHand = handKey !== lastHandKey;
  if (newHand) {
    lastHandKey = handKey;
    lastBoardLen = 0;
  }

  // ----- Meta pill -----
  const metaPill = document.getElementById('table-meta-pill');
  const parts = [`<strong>Hand #${view.handNumber}</strong>`, `盲注 ${view.config.smallBlind}/${view.config.bigBlind}`];
  if (view.config.ante > 0) parts.push(`Ante ${view.config.ante}`);
  if (view.config.mode === 'sng-6max') {
    parts.push(`Lv.${view.blindLevel}`);
    if (view.tournament) parts.push(`剩 ${view.tournament.playersLeft}/${view.tournament.totalPlayers} 人`);
  }
  metaPill.innerHTML = parts.join('<span class="meta-dot"></span>');

  // ----- Scenario banner -----
  const scenBanner = document.getElementById('scenario-banner');
  if (view.activeScenarioTitle) {
    scenBanner.classList.remove('hidden');
    scenBanner.innerHTML = `
      <span>🎯 <strong>情境訓練：</strong>${escapeHtml(view.activeScenarioTitle)} <span style="color:var(--text-2)">（不計入 HUD 與籌碼）</span></span>
      <button class="small-btn" id="btn-exit-scenario">結束情境，回到牌桌</button>`;
  } else {
    scenBanner.classList.add('hidden');
    scenBanner.innerHTML = '';
  }

  // ----- Street & pot -----
  const streetZh = { preflop: '翻牌前', flop: '翻牌', turn: '轉牌', river: '河牌', showdown: '攤牌' };
  document.getElementById('street-badge').textContent =
    view.handNumber === 0 ? 'READY' : (streetZh[view.street] ?? view.street).toUpperCase();
  document.getElementById('pot-display').innerHTML =
    `${chipStackHtml(view.pot, bb)} 底池 ${fmt(view.pot)} <small>${(view.pot / bb).toFixed(1)} BB</small>`;

  const sidePotsEl = document.getElementById('side-pots');
  sidePotsEl.innerHTML =
    view.pots.length > 1
      ? view.pots
          .map((p, i) => `<span class="side-pot">${i === 0 ? '主池' : `邊池 ${i}`} ${fmt(p.amount)}</span>`)
          .join('')
      : '';

  // ----- Board -----
  const boardEl = document.getElementById('board-cards');
  const highlight = new Set();
  const topWinner = !view.handActive ? view.winners.find((w) => w.handEval) : null;
  if (topWinner?.handEval?.bestFive) for (const c of topWinner.handEval.bestFive) highlight.add(c.code);
  const slots = [];
  for (let i = 0; i < 5; i++) {
    const c = view.board[i];
    if (c) {
      const anim = i >= lastBoardLen ? 'flip-in' : '';
      const style = anim ? ` style="animation-delay:${(i - lastBoardLen) * 110}ms"` : '';
      const hl = highlight.has(c.code) ? 'highlight' : '';
      slots.push(renderCardHtml(c, '', `${anim} ${hl}`).replace('class="playing-card', `${style} class="playing-card`));
    } else {
      slots.push('<div class="card-slot"></div>');
    }
  }
  boardEl.innerHTML = slots.join('');
  lastBoardLen = view.board.length;

  // ----- Result banner -----
  const winnerBanner = document.getElementById('winner-banner');
  const lastHand = view.recentHands[0];
  const sameHand = lastHand && lastHand.handNumber === view.handNumber;
  if (!view.handActive && view.winners.length > 0) {
    const bySeat = new Map();
    for (const w of view.winners) {
      const cur = bySeat.get(w.seatIndex) ?? { ...w, amount: 0 };
      cur.amount += w.amount;
      bySeat.set(w.seatIndex, cur);
    }
    const lines = Array.from(bySeat.values()).map((w) => {
      const desc = w.wonByFold ? '其他人棄牌' : w.handEval?.descriptionZh ?? '攤牌';
      return `🏆 ${escapeHtml(w.playerName)} 贏得 ${fmt(w.amount)}（${escapeHtml(desc)}）`;
    });
    let sub = '';
    if (sameHand) {
      const net = lastHand.heroNetChips;
      sub = `你本手 ${net >= 0 ? '+' : ''}${fmt(net)}（${lastHand.heroNetBb >= 0 ? '+' : ''}${lastHand.heroNetBb} BB）`;
      if (lastHand.heroAudits.length) sub += ` · 決策損失 ${lastHand.totalEvLossBb} BB`;
    }
    const t = view.tournament;
    if (t?.over) {
      sub = t.heroPlace === 1 ? '🥇 恭喜！你贏下了整場 SNG！' : `SNG 結束：你獲得第 ${t.heroPlace ?? '?'} 名${t.winnerName ? ` · 冠軍 ${escapeHtml(t.winnerName)}` : ''}`;
    }
    winnerBanner.classList.remove('hidden');
    winnerBanner.innerHTML = `<div class="result-main">${lines.join('<br/>')}</div>${sub ? `<div class="result-sub">${sub}</div>` : ''}`;
  } else {
    winnerBanner.classList.add('hidden');
    winnerBanner.innerHTML = '';
  }

  // ----- Seats, bets, dealer button -----
  const angles = view.seats.length === 2 ? ANGLES_2 : ANGLES_6;
  const winnerAmounts = new Map();
  if (!view.handActive) {
    for (const w of view.winners) winnerAmounts.set(w.seatIndex, (winnerAmounts.get(w.seatIndex) ?? 0) + w.amount);
  }
  const showdownEvals = new Map();
  if (sameHand && !view.handActive) {
    for (const s of lastHand.seats) if (s.handEval && !s.folded) showdownEvals.set(s.seatIndex, s.handEval);
  }
  const heroSeat = view.seats[view.heroSeatIndex];
  const heroDealtKey = `${handKey}:${heroSeat?.holeCards.map((c) => c.code).join('') ?? ''}`;
  const animateDeal = heroDealtKey !== lastHeroDealt && view.handActive;
  lastHeroDealt = heroDealtKey;

  // Latest action: announced in the center and emphasized on the seat; animate only when new.
  const latest = view.actions.length ? view.actions[view.actions.length - 1] : null;
  const latestKey = `${handKey}:${view.actions.length}`;
  const latestFresh = latestKey !== lastLatestKey;
  lastLatestKey = latestKey;
  const lastBySeat = new Map();
  if (view.handActive) {
    for (const a of view.actions) if (a.street === view.street) lastBySeat.set(a.seatIndex, a);
  }
  const announce = document.getElementById('action-announce');
  if (announce) {
    if (view.handActive && latest) {
      const who = latest.seatIndex === view.heroSeatIndex ? '你' : shortName(latest.playerName);
      const streetNote = latest.street !== view.street ? `<span class="ann-note">→ ${STREET_ZH[view.street] ?? ''}</span>` : '';
      announce.innerHTML = `<span class="ann-inner ${latestFresh ? 'fresh' : ''}"><span class="ann-pos">${latest.position}</span>${escapeHtml(who)} <b class="${actionClass(latest.type)}">${escapeHtml(describeAction(latest))}</b>${streetNote}</span>`;
    } else {
      announce.innerHTML = '';
    }
  }
  renderActionLog(view, latestFresh);

  const seatsHtml = [];
  const betsHtml = [];
  view.seats.forEach((seat, idx) => {
    const ang = angles[idx] ?? 90;
    const pos = polar(ang, 41, 38.5);
    const isActing = view.handActive && view.actingSeatIndex === seat.seatIndex;
    const isThinking = aiThinkingSeatIndex === seat.seatIndex;
    const won = winnerAmounts.get(seat.seatIndex);
    const isHero = seat.isHuman;

    // Cards
    let cardsHtml = '';
    const dealClass = animateDeal ? 'deal-in' : '';
    if (seat.holeCards.length === 2) {
      const reveal = isHero || seat.shownAtShowdown || !view.handActive;
      if (reveal) {
        const studyOnly = !isHero && !seat.shownAtShowdown;
        if (studyOnly && !view.config.coachMode) {
          cardsHtml = '';
        } else {
          const extra = `${studyOnly ? 'dimmed' : ''} ${dealClass}`;
          const size = isHero ? 'lg' : 'sm';
          cardsHtml = seat.holeCards
            .map((c, i) => renderCardHtml(c, size, `${extra} ${highlight.has(c.code) ? 'highlight' : ''}`).replace('class="playing-card', `style="animation-delay:${i * 90 + idx * 40}ms" class="playing-card`))
            .join('');
        }
      }
    } else if (seat.cardsHidden) {
      cardsHtml = [0, 1]
        .map((i) => renderCardHtml(null, 'sm', dealClass).replace('class="playing-card', `style="animation-delay:${i * 90 + idx * 40}ms" class="playing-card`))
        .join('');
    }

    const persona = PERSONA_META[seat.aiConfig?.persona] ?? { icon: '🙂', hue: 150, label: '' };
    const avatarIcon = isHero ? '😎' : persona.icon;
    const hue = isHero ? 152 : persona.hue;
    const providerKey = seat.aiConfig?.provider ?? 'builtin-gto';
    const providerPill = isHero
      ? '<span class="provider-pill p-hero">YOU</span>'
      : `<span class="provider-pill p-${providerKey}">${PROVIDER_SHORT[providerKey] ?? providerKey}</span>`;
    const hudMini = seat.hud.handsPlayed >= 5 ? `VPIP ${seat.hud.vpip} / PFR ${seat.hud.pfr}` : persona.label;

    const talk = seat.lastThought?.tableTalk ? `<div class="seat-talk">「${escapeHtml(seat.lastThought.tableTalk)}」</div>` : '';
    let under = '';
    if (isThinking) {
      under = `<div class="seat-thinking">${PROVIDER_SHORT[providerKey] ?? 'AI'} 思考中 <span class="dots"><span></span><span></span><span></span></span><span class="think-secs"></span></div>`;
    } else if (showdownEvals.has(seat.seatIndex)) {
      under = `<div class="hand-label">${escapeHtml(showdownEvals.get(seat.seatIndex).categoryNameZh ?? '')}</div>`;
    } else if (lastBySeat.has(seat.seatIndex)) {
      // This street's action stays visible under the seat until the street ends
      const a = lastBySeat.get(seat.seatIndex);
      const isLatest = a === latest;
      under = `<div class="seat-action ${actionClass(a.type)} ${isLatest ? 'latest' : ''} ${isLatest && latestFresh ? 'fresh' : ''}">${escapeHtml(describeAction(a))}</div>`;
    } else if (seat.folded && view.handActive) {
      under = `<div class="seat-action act-fold">棄牌</div>`;
    } else if (seat.lastAction && (!view.handActive || view.street === 'preflop')) {
      under = `<div class="seat-action ${actionClass(seat.lastAction)}">${escapeHtml(localizeAction(seat.lastAction))}</div>`;
    }

    const showPos = view.handNumber > 0 && !seat.sittingOut;
    seatsHtml.push(`
      <div class="seat ${isHero ? 'is-hero' : ''} ${!view.handActive && view.config.coachMode ? 'study' : ''} ${seat.folded && view.handNumber > 0 ? 'folded' : ''} ${seat.sittingOut ? 'sitting-out' : ''} ${isActing ? 'is-acting' : ''} ${won ? 'is-winner' : ''} ${latest && view.handActive && latest.seatIndex === seat.seatIndex ? 'just-acted' : ''}"
           style="left:${pos.left}%; top:${pos.top}%;">
        ${talk}
        <div class="seat-cards">${cardsHtml}</div>
        <div class="seat-plate">
          ${won ? `<div class="win-badge">+${fmt(won)}</div>` : ''}
          ${showPos ? `<span class="pos-badge pos-${seat.position}">${seat.position}</span>` : ''}
          <div class="avatar" style="--hue:${hue}">${avatarIcon}</div>
          <div class="plate-info">
            <span class="seat-name" title="${escapeHtml(seat.name)}">${escapeHtml(seat.name)}</span>
            <span class="seat-stack">${seat.sittingOut ? '淘汰' : fmt(seat.chips)}<small>${seat.sittingOut ? '' : `${(seat.chips / bb).toFixed(1)}BB`}</small></span>
          </div>
        </div>
        <div class="seat-sub">${providerPill}<span>${escapeHtml(hudMini)}</span></div>
        ${under}
      </div>`);

    // Bet chips on the felt between the seat and the pot
    if (view.handActive && seat.streetBet > 0) {
      const bp = polar(ang, 25, 23);
      betsHtml.push(`<div class="bet-chips" style="left:${bp.left}%; top:${bp.top}%;">${chipStackHtml(seat.streetBet, bb)}${fmt(seat.streetBet)}</div>`);
    }
  });

  if (view.handNumber > 0) {
    const dIdx = view.seats.findIndex((s) => s.seatIndex === view.dealerSeatIndex);
    if (dIdx >= 0) {
      const dp = polar((angles[dIdx] ?? 90) + (view.seats.length === 2 ? 26 : 24), 33, 30);
      betsHtml.push(`<div class="dealer-button" style="left:${dp.left}%; top:${dp.top}%;" title="莊家按鈕 (Dealer Button)">D</div>`);
    }
  }

  document.getElementById('seats-layer').innerHTML = seatsHtml.join('');
  document.getElementById('bets-layer').innerHTML = betsHtml.join('');
}
