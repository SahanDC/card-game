/* global io */
const socket = io();
const $ = (id) => document.getElementById(id);
const SYM = { S: '♠', H: '♥', D: '♦', C: '♣', NT: 'No trumps' };
const RED = new Set(['H', 'D']);

let playerId = localStorage.getItem('playerId');
if (!playerId) {
  playerId = Math.random().toString(36).slice(2) + Date.now().toString(36);
  localStorage.setItem('playerId', playerId);
}
$('name').value = localStorage.getItem('name') || '';

// Start loading all card images early so they show instantly when dealt.
for (const s of ['S', 'H', 'D', 'C']) {
  for (const r of ['6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']) new Image().src = `cards/${r}${s}.svg`;
}

// ---- Game modes (the server has the same table in src/game.js) ----
const MODES = {
  '5of8': { name: 'Five of Eight', cards: 'A K Q J 10 9', deck: 24, handSize: 8, minBid: 5, deal: '3, then 2, then 3' },
  '7of12': { name: 'Seven of Twelve', cards: 'A K Q J 10 9 8 7 6', deck: 36, handSize: 12, minBid: 7, deal: '4, then 4, then 4' },
  omi: { name: 'Omi', cards: 'A K Q J 10 9 8 7', deck: 32, handSize: 8, players: 4, teams: true, deal: '4, then 4' },
};
const LEVELS = { easy: 'Easy', medium: 'Medium', hard: 'Hard' }; // how well the bots play
const home = {
  mode: MODES[localStorage.getItem('mode')] ? localStorage.getItem('mode') : '5of8',
  target: Number(localStorage.getItem('target')) || 10,
  level: LEVELS[localStorage.getItem('level')] ? localStorage.getItem('level') : 'medium',
};
const clampTarget = (n) => Math.min(50, Math.max(3, Math.round(Number(n)) || 10));

function rulesFor(id, target) {
  const m = MODES[id];
  if (m.teams) {
    return [
      `4 players in two teams: partners sit opposite each other. Cards ${m.cards} of all four suits (${m.deck} cards).`,
      'Each player gets 4 cards. The player who got the first card looks at those 4 and calls trumps. Then everyone gets 4 more (8 each).',
      'The trump caller leads the first trick. You must follow the suit led if you can. Highest trump wins, otherwise highest card of the suit led. The trick winner leads next.',
      'A team needs 5 of the 8 tricks. Trump callers win → +1. Trump callers lose → the other team +2. All 8 tricks → +3.',
      'A 4–4 draw scores nothing, and the next hand is worth +1 extra (so a sweep after a draw is +4). Draws in a row add up.',
      `The next player gets the first card each hand. First team to ${target} points wins.`,
    ];
  }
  const bids = [];
  for (let b = m.minBid; b <= m.handSize; b++) bids.push(b);
  const win = bids.map((b) => `${b} → +${b - m.minBid + 2}`).join(', ');
  const lose = bids.map((b) => `${b} → +${b - m.minBid + 1}`).join(', ');
  return [
    `Cards ${m.cards} of all four suits (${m.deck} cards). Each player gets ${m.handSize}, dealt ${m.deal}.`,
    `Bidding starts with the player who got the first card. Bid how many of the ${m.handSize} tricks you will take (${m.minBid}–${m.handSize}), or pass. Each bid must be higher than the last. Once you pass, you are out of the bidding.`,
    'The highest bidder plays alone against the other two and chooses trumps (or no trumps).',
    'The player who got the first card always leads the first trick. You must follow the suit led if you can. Highest trump wins, otherwise highest card of the suit led. The trick winner leads next.',
    `Make your bid and you score: ${win}. Fail and each defender scores instead: ${lose}. The bidder never loses points.`,
    `If nobody bids, the round is abandoned with no points, and the next player gets the first card. First to ${target} points wins. If two players get there level, play continues until one is ahead.`,
  ];
}

function renderHome() {
  const m = MODES[home.mode];
  $('homeSub').innerHTML = `<b>${m.name}</b> · ` + (m.teams
    ? `4 players in 2 teams · ${m.deck} cards · first team to ${home.target} points`
    : `3 players · ${m.deck} cards · first to ${home.target} points`);
  for (const b of document.querySelectorAll('.mode-card')) {
    const on = b.dataset.mode === home.mode;
    b.classList.toggle('selected', on);
    b.setAttribute('aria-checked', on);
  }
  for (const b of document.querySelectorAll('.level')) {
    const on = b.dataset.level === home.level;
    b.classList.toggle('selected', on);
    b.setAttribute('aria-pressed', on);
  }
  $('target').value = home.target;
  $('quick').textContent = `Play vs ${(m.players || 3) - 1} bots`;
  $('rulesList').innerHTML = rulesFor(home.mode, home.target).map((r) => `<li>${r}</li>`).join('');
  localStorage.setItem('mode', home.mode);
  localStorage.setItem('target', home.target);
  localStorage.setItem('level', home.level);
}

for (const b of document.querySelectorAll('.mode-card')) {
  b.onclick = () => { home.mode = b.dataset.mode; renderHome(); };
}
for (const b of document.querySelectorAll('.level')) {
  b.onclick = () => { home.level = b.dataset.level; renderHome(); };
}
for (const b of document.querySelectorAll('.step')) {
  b.onclick = () => { home.target = clampTarget(home.target + Number(b.dataset.step)); renderHome(); };
}
$('target').onchange = () => { home.target = clampTarget($('target').value); renderHome(); };
renderHome();

let state = null;
let quickStart = false;

function name() {
  const n = $('name').value.trim() || 'Player';
  localStorage.setItem('name', n);
  return n;
}

function show(screen) {
  for (const s of ['home', 'lobby', 'table']) $(s).classList.toggle('hidden', s !== screen);
  $('leaveBtn').classList.toggle('hidden', screen === 'home');
  document.body.classList.toggle('in-room', screen !== 'home');
}

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add('hidden'), 2500);
}

const SUIT_NAME = { S: 'Spades', H: 'Hearts', D: 'Diamonds', C: 'Clubs', NT: 'No trumps' };
const REDUCED_MOTION = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Where each table position sits relative to the trick area (used for fly-in / collect).
const OFFSET = { bottom: ['0px', '190px'], left: ['-240px', '-20px'], right: ['240px', '-20px'], top: ['0px', '-200px'] };

// Where each seat sits on screen. You are always at the bottom; play goes bottom → left → (top) → right.
function seating(s) {
  const n = s.seats.length;
  const me = s.mySeat;
  const at = (k) => (me + k) % n;
  const seats = n === 4
    ? { bottom: me, left: at(1), top: at(2), right: at(3) }
    : { bottom: me, left: at(1), right: at(2) };
  const pos = {};
  for (const [p, seat] of Object.entries(seats)) pos[seat] = p;
  return { seats, pos, n };
}

const isTeams = (s) => !!(s.mode && s.mode.teams);
const teamOf = (seat) => seat % 2;
const partnerOf = (s, seat) => (seat + 2) % s.seats.length;

// Animation memory, so a re-render does not replay animations that already ran.
const seenTrickCards = new Set(); // "round:seat:card"
let collect = { key: null, start: 0 }; // trick currently being swept to its winner
let deal = { round: null, start: 0, animate: false };
let sortTimer = null;
function turnMsg() {
  return '<b>Your turn</b> — play a card.';
}

function tapCard(card) {
  socket.emit('play', card);
}
let prevTricks = [0, 0, 0];
const SORT_PAUSE = 400; // pause after the last card lands, before sorting
const COLLECT_DELAY = 950;
const COLLECT_TIME = 450;

// ---- Appearance settings (saved per browser) ----
const TABLES = {
  Green: ['#2f9a63', '#1a6b43', '#0f4129', '#08251a'],
  Blue: ['#2f7fb0', '#1b5a85', '#0f3a59', '#081f33'],
  Red: ['#b0333f', '#82202b', '#55131b', '#2e080d'],
  Purple: ['#7a4fb5', '#563488', '#38205c', '#1d0f33'],
  Teal: ['#2aa198', '#197a73', '#0f4f4b', '#082b29'],
  Wood: ['#a06a3a', '#7a4e28', '#52331a', '#2b1a0c'],
  Charcoal: ['#5a6068', '#3d4248', '#26292d', '#121416'],
};
const BACKS = {
  Red: ['#9c2b2b', '#b53a3a'],
  Blue: ['#1f4f9c', '#2f63b5'],
  Green: ['#1f7a45', '#2c9358'],
  Purple: ['#5b2b9c', '#7040b5'],
  Pink: ['#b5306e', '#cf4686'],
  Gold: ['#a8801f', '#c49a2c'],
  Black: ['#1d1d1f', '#3a3a3e'],
};

function backSvgUrl([c1, c2]) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 174"><defs><pattern id="p" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="10" height="10" fill="${c1}"/><rect width="5" height="10" fill="${c2}"/></pattern></defs><rect x="1" y="1" width="118" height="172" rx="8" fill="#fff" stroke="#999"/><rect x="7" y="7" width="106" height="160" rx="5" fill="url(#p)"/><rect x="7" y="7" width="106" height="160" rx="5" fill="none" stroke="#fff" stroke-width="2"/><ellipse cx="60" cy="87" rx="22" ry="30" fill="#fff" opacity=".9"/><text x="60" y="97" font-family="Georgia, serif" font-size="28" text-anchor="middle" fill="${c1}">TT</text></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

const prefs = { table: 'Green', back: 'Red', ...JSON.parse(localStorage.getItem('prefs') || '{}') };

function applyPrefs() {
  const root = document.documentElement.style;
  (TABLES[prefs.table] || TABLES.Green).forEach((c, i) => root.setProperty(`--felt${i + 1}`, c));
  root.setProperty('--back-img', backSvgUrl(BACKS[prefs.back] || BACKS.Red));
  localStorage.setItem('prefs', JSON.stringify(prefs));
  for (const el of document.querySelectorAll('.swatch')) {
    el.classList.toggle('selected', prefs[el.dataset.kind] === el.dataset.name);
  }
}

(function buildSettings() {
  for (const [name, c] of Object.entries(TABLES)) {
    const b = document.createElement('button');
    b.className = 'swatch table-swatch';
    Object.assign(b.dataset, { kind: 'table', name });
    b.style.background = `radial-gradient(circle at 50% 40%, ${c[0]}, ${c[2]})`;
    b.innerHTML = `<span>${name}</span>`;
    b.onclick = () => { prefs.table = name; applyPrefs(); };
    $('tableSwatches').append(b);
  }
  for (const [name, c] of Object.entries(BACKS)) {
    const b = document.createElement('button');
    b.className = 'swatch back-swatch';
    Object.assign(b.dataset, { kind: 'back', name });
    b.innerHTML = `<i style='background-image:${backSvgUrl(c).replace(/'/g, '%27')}'></i><span>${name}</span>`;
    b.onclick = () => { prefs.back = name; applyPrefs(); };
    $('backSwatches').append(b);
  }
  $('settingsBtn').onclick = () => $('settings').showModal();
  $('settingsClose').onclick = () => $('settings').close();
  $('settings').addEventListener('click', (e) => { if (e.target === $('settings')) $('settings').close(); });
  applyPrefs();
})();

// Floating suit symbols in the background.
(function makeBackground() {
  const bg = $('bg');
  const suits = ['♠', '♥', '♦', '♣'];
  for (let i = 0; i < 18; i++) {
    const f = document.createElement('span');
    const sym = suits[i % 4];
    f.className = 'floater' + (sym === '♥' || sym === '♦' ? ' red' : '');
    f.textContent = sym;
    f.style.left = `${Math.random() * 100}%`;
    f.style.fontSize = `${28 + Math.random() * 70}px`;
    f.style.animationDuration = `${22 + Math.random() * 30}s`;
    f.style.animationDelay = `${-Math.random() * 50}s`;
    bg.append(f);
  }
})();

function cardEl(card, { onClick, disabled, trump } = {}) {
  const el = document.createElement(onClick ? 'button' : 'div');
  const suit = card.slice(-1);
  const rank = card.slice(0, -1);
  const isTrump = trump && trump !== 'NT' && suit === trump;
  el.className = 'card' + (disabled ? ' disabled' : '') + (isTrump ? ' trump' : '');
  el.dataset.card = card;
  el.innerHTML = `<img src="cards/${card}.svg" alt="${rank}${SYM[suit]}" draggable="false" />`
    + (isTrump ? '<span class="trump-tag" title="Trump">★</span>' : '');
  if (onClick) {
    el.disabled = !!disabled;
    el.onclick = onClick;
  }
  return el;
}

// ---- Home ----
$('quick').onclick = () => {
  quickStart = true;
  socket.emit('create', { name: name(), playerId, mode: home.mode, target: home.target, level: home.level });
};
$('create').onclick = () => socket.emit('create', { name: name(), playerId, mode: home.mode, target: home.target, level: home.level });
$('join').onclick = () => socket.emit('join', { code: $('code').value, name: name(), playerId });
$('code').addEventListener('keydown', (e) => e.key === 'Enter' && $('join').onclick());

// ---- Lobby ----
$('addBot').onclick = () => socket.emit('addBot');
$('lobbyMode').onchange = () => socket.emit('setOptions', { mode: $('lobbyMode').value });
$('lobbyTarget').onchange = () => socket.emit('setOptions', { target: clampTarget($('lobbyTarget').value) });
$('lobbyLevel').onchange = () => socket.emit('setOptions', { level: $('lobbyLevel').value });
$('start').onclick = () => socket.emit('start');
// Leave to the main screen at any time. Mid-game, a bot keeps your seat warm.
function leaveRoom() {
  const s = state;
  const inGame = s && ['bidding', 'trump', 'playing', 'roundEnd'].includes(s.phase);
  if (inGame && !confirm(`Leave this game?\n\nA bot will play your seat until you come back. To return, join room ${s.code} from the main screen.`)) return;
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  socket.emit('leave');
  localStorage.removeItem('room');
  history.replaceState(null, '', location.pathname);
  if (inGame) $('code').value = s.code; // ready to rejoin
  state = null;
  show('home');
}
$('leave').onclick = leaveRoom;
$('leaveBtn').onclick = leaveRoom;

let autoRejoin = false; // rejoining a saved room on page load: fail quietly if it is gone

socket.on('errorMsg', (msg) => {
  if (msg === 'Room not found.') {
    localStorage.removeItem('room');
    if (autoRejoin) {
      autoRejoin = false;
      history.replaceState(null, '', location.pathname);
      return;
    }
  }
  toast(msg);
});

socket.on('connect', () => {
  const fromUrl = new URLSearchParams(location.search).get('room');
  const code = fromUrl || localStorage.getItem('room');
  if (code) {
    autoRejoin = !fromUrl; // a shared link that fails should still say so
    socket.emit('join', { code, name: name(), playerId });
  }
});

socket.on('state', (s) => {
  state = s;
  autoRejoin = false;
  localStorage.setItem('room', s.code);
  if (new URLSearchParams(location.search).get('room') !== s.code) {
    history.replaceState(null, '', `?room=${s.code}`);
  }
  if (quickStart && s.phase === 'lobby') {
    quickStart = false;
    const empty = s.seats.filter((p) => !p).length;
    for (let i = 0; i < empty; i++) socket.emit('addBot');
    socket.emit('start');
    return;
  }
  render();
});

function seatName(i) {
  const p = state.seats[i];
  if (!p) return '—';
  return i === state.mySeat ? `${p.name} (you)` : p.name;
}

function render() {
  if (state.phase === 'lobby') return renderLobby();
  show('table');
  renderTable();
}

function renderLobby() {
  show('lobby');
  $('lobbyCode').textContent = state.code;
  $('lobbyMode').value = state.nextMode;
  $('lobbyLevel').value = state.level;
  if (document.activeElement !== $('lobbyTarget')) $('lobbyTarget').value = state.nextTarget;
  const link = `${location.origin}${location.pathname}?room=${state.code}`;
  $('shareLink').textContent = link;
  $('shareLink').href = link;
  const list = $('seatList');
  list.innerHTML = '';
  state.seats.forEach((p, i) => {
    const li = document.createElement('li');
    const team = state.mode.teams ? `Team ${teamOf(i) + 1} · ` : '';
    li.textContent = team + (p ? `${seatName(i)}${p.connected ? '' : ' (offline)'}` : 'Empty seat');
    if (state.mode.teams) li.classList.add(teamOf(i) ? 'team-b' : 'team-a');
    if (p && p.isBot) {
      const b = document.createElement('button');
      b.className = 'link';
      b.textContent = 'remove';
      b.onclick = () => socket.emit('removeSeat', i);
      li.append(' ', b);
    }
    list.append(li);
  });
  const full = state.seats.every(Boolean);
  $('addBot').disabled = full;
  $('start').disabled = !full;
}

function badges(i) {
  const s = state;
  const out = [];
  if (isTeams(s)) {
    if (i === s.declarer) out.push('<span class="badge decl">Trump caller</span>');
    else if (i === s.firstSeat) out.push('<span class="badge">First card</span>');
    if (i !== s.mySeat && i === partnerOf(s, s.mySeat)) out.push('<span class="badge partner">Partner</span>');
    return out.join(' ');
  }
  if (i === s.firstSeat) out.push('<span class="badge">First card</span>');
  if (s.declarer === i) out.push(`<span class="badge decl">Bid ${s.highBid}</span>`);
  else if (s.declarer !== null) out.push('<span class="badge def">Defender</span>');
  if (s.phase === 'bidding' && s.bids[i] !== null) {
    out.push(`<span class="badge">${s.bids[i] === 0 ? 'Pass' : 'Bid ' + s.bids[i]}</span>`);
  }
  return out.join(' ');
}

function playerBox(i) {
  const p = state.seats[i];
  const turn = ['bidding', 'trump', 'playing'].includes(state.phase) && state.turn === i;
  const offline = p && p.away ? ' <em class="away">(left · bot playing)</em>'
    : p && !p.connected ? ' <em>(offline)</em>' : '';
  // Big trick counter in the box's empty right side, once play has started.
  const teams = isTeams(state);
  let tricks = '';
  if (state.declarer !== null && state.declarer !== undefined && state.phase !== 'trump') {
    if (teams) {
      // Omi: show the team's combined tricks, out of the 5 needed.
      const mate = partnerOf(state, i);
      const n = state.tricks[i] + state.tricks[mate];
      const before = (prevTricks[i] || 0) + (prevTricks[mate] || 0);
      const bump = n > before ? ' bump' : '';
      const caller = teamOf(i) === teamOf(state.declarer);
      tricks = `<div class="ptricks${caller ? ' decl' : ''}${bump}">
        <div class="pt-num">${n}<span class="pt-of">/5</span></div><div class="pt-label">team</div></div>`;
    } else {
      const n = state.tricks[i];
      const bump = n > (prevTricks[i] || 0) ? ' bump' : '';
      const target = i === state.declarer ? `<span class="pt-of">/${state.highBid}</span>` : '';
      tricks = `<div class="ptricks${i === state.declarer ? ' decl' : ''}${bump}">
        <div class="pt-num">${n}${target}</div><div class="pt-label">${n === 1 ? 'trick' : 'tricks'}</div></div>`;
    }
  }
  const side = teams ? (teamOf(i) === teamOf(state.mySeat) ? ' us' : ' them') : '';
  const own = teams ? ` <span class="own">(${state.tricks ? state.tricks[i] : 0} won)</span>` : '';
  return `<div class="pbox${turn ? ' turn' : ''}${side}">
    <div class="pinfo">
      <div class="pname">${seatName(i)}${offline}</div>
      <div>${badges(i)}</div>
      <div class="pstats">${teams ? 'Team score' : 'Score'} <b>${p.score}</b>${state.phase === 'playing' ? own : ''}</div>
    </div>
    ${tricks}
  </div>`;
}

// Delay (ms) for the k-th card a seat receives, following the 3-2-3 deal around the table.
function dealDelay(seat, k) {
  const n = state.seats.length;
  const offset = (seat - state.firstSeat + n) % n;
  // Find which packet card k belongs to (3-2-3 or 4-4-4) and its place inside it.
  let packet = 0;
  let start = 0;
  for (const size of state.mode.packets) {
    if (k < start + size) break;
    start += size;
    packet++;
  }
  const within = k - start;
  return (packet * n + offset) * 220 + within * 60;
}

// Apply the deal animation, continuing from where it is if we re-render mid-deal.
function animateDeal(el, seat, k) {
  if (!deal.animate || REDUCED_MOTION || k < deal.fromIndex) return;
  const delay = dealDelay(seat, k) - (performance.now() - deal.start);
  if (delay < -400) return;
  el.classList.add('dealing');
  el.style.animationDelay = `${delay}ms`;
}

function renderOpp(el, i) {
  el.innerHTML = playerBox(i);
  const backs = document.createElement('div');
  backs.className = 'backs';
  for (let k = 0; k < state.cardCounts[i]; k++) {
    const b = document.createElement('div');
    b.className = 'back';
    if (!state.history.length && !state.currentTrick.length) animateDeal(b, i, k);
    backs.append(b);
  }
  el.append(backs);
}

function trumpPill(s) {
  if (!s.trump) return '<span class="trump-pill none">Trumps: not chosen yet</span>';
  if (s.trump === 'NT') return '<span class="trump-pill">No trumps</span>';
  return `<span class="trump-pill ${RED.has(s.trump) ? 'red' : ''}">Trumps <span class="big">${SYM[s.trump]}</span> ${SUIT_NAME[s.trump]}</span>`;
}

function renderTrick(s, pos) {
  const trick = $('trick');
  trick.innerHTML = '';

  if (s.trump) {
    const mark = document.createElement('div');
    mark.className = 'trump-mark' + (RED.has(s.trump) ? ' red' : '');
    mark.textContent = s.trump === 'NT' ? 'NT' : SYM[s.trump];
    trick.append(mark);
  }

  const completed = !s.currentTrick.length && s.lastTrick;
  let showing = s.currentTrick.length ? s.currentTrick : (completed ? s.lastTrick.cards : []);
  const winnerPos = completed ? pos[s.lastTrick.winner] : null;

  // A finished trick is swept toward its winner while play continues.
  let sweep = false;
  let sweepDelay = COLLECT_DELAY;
  if (completed && s.phase === 'playing' && !REDUCED_MOTION) {
    const key = `${s.round}:${s.history.length}`;
    if (collect.key !== key) collect = { key, start: performance.now() };
    const elapsed = performance.now() - collect.start;
    if (elapsed > COLLECT_DELAY + COLLECT_TIME) {
      showing = []; // already swept away
    } else {
      sweep = true;
      sweepDelay = COLLECT_DELAY - elapsed;
    }
  }

  for (const { seat, card } of showing) {
    const slot = document.createElement('div');
    const p = pos[seat];
    slot.className = `slot slot-${p}`;
    const c = cardEl(card, { trump: s.trump });
    if (completed && seat === s.lastTrick.winner) c.classList.add('won');
    slot.append(c);

    const key = `${s.round}:${seat}:${card}`;
    if (!seenTrickCards.has(key) && !REDUCED_MOTION) {
      slot.classList.add('fly');
      slot.style.setProperty('--fx', OFFSET[p][0]);
      slot.style.setProperty('--fy', OFFSET[p][1]);
    }
    seenTrickCards.add(key);
    if (sweep) {
      slot.classList.add('collect');
      slot.style.setProperty('--cx', OFFSET[winnerPos][0]);
      slot.style.setProperty('--cy', OFFSET[winnerPos][1]);
      slot.style.setProperty('--cdelay', `${sweepDelay}ms`);
    }
    trick.append(slot);
  }

  if (completed && s.phase === 'playing') {
    const note = document.createElement('div');
    note.className = 'trick-note';
    note.textContent = `${s.seats[s.lastTrick.winner].name} took the trick`;
    trick.append(note);
  }
}

// ---- Trick viewer: replay this round's tricks on a mini table ----
let replayIndex = 0;
let replayKey = null; // round + trick shown, to animate only when it changes
let replayCount = 0; // tricks available at the last render

const ARROW_ANGLE = { bottom: 90, left: 200, right: -20, top: -90 }; // degrees, arrow drawn pointing right

function renderHistory(s) {
  const n = s.history.length;
  $('historyBtn').disabled = n === 0;
  $('histCount').textContent = n;
  if ($('replay').open) {
    if (!n) return $('replay').close();
    // If you were looking at the newest trick, follow along when another finishes.
    if (replayIndex === replayCount - 1) replayIndex = n - 1;
    replayIndex = Math.min(replayIndex, n - 1);
    renderReplay();
  }
  replayCount = n;
}

function openReplay() {
  if (!state || !state.history || !state.history.length) return;
  replayIndex = state.history.length - 1; // start at the most recent trick
  replayKey = null;
  $('replay').showModal();
  renderReplay();
}

function stepReplay(d) {
  const n = state.history.length;
  const next = replayIndex + d;
  if (next < 0 || next >= n) return;
  replayIndex = next;
  renderReplay();
}

function renderReplay() {
  const s = state;
  const n = s.history.length;
  const t = s.history[replayIndex];
  const me = s.mySeat;
  const { seats, pos } = seating(s);
  const nameOf = (seat) => (seat === me ? 'You' : s.seats[seat].name);
  const key = `${s.round}:${replayIndex}`;
  const animate = key !== replayKey && !REDUCED_MOTION;
  replayKey = key;

  $('replayTitle').textContent = `Trick ${replayIndex + 1} of ${n}`;
  $('replayPrev').disabled = replayIndex === 0;
  $('replayNext').disabled = replayIndex === n - 1;

  const board = $('replayBoard');
  board.innerHTML = '';
  board.classList.toggle('four', s.seats.length === 4);
  if (s.trump) {
    const mark = document.createElement('div');
    mark.className = 'trump-mark' + (RED.has(s.trump) ? ' red' : '');
    mark.textContent = s.trump === 'NT' ? 'NT' : SYM[s.trump];
    board.append(mark);
  }
  for (const [p, seat] of Object.entries(seats)) {
    const label = document.createElement('div');
    label.className = `rlabel rlabel-${p}` + (seat === t.winner ? ' winner' : '');
    label.textContent = nameOf(seat) + (isTeams(s) && seat === partnerOf(s, me) ? ' (partner)' : '');
    board.append(label);
  }

  t.cards.forEach(({ seat, card }, k) => {
    const p = pos[seat];
    const slot = document.createElement('div');
    slot.className = `slot slot-${p}`;
    const c = cardEl(card, { trump: s.trump });
    if (seat === t.winner) c.classList.add('won');
    slot.append(c);
    const order = document.createElement('span');
    order.className = 'play-order';
    order.textContent = k === 0 ? '1 · led' : String(k + 1);
    slot.append(order);
    if (animate) {
      slot.classList.add('fly');
      slot.style.setProperty('--fx', OFFSET[p][0]);
      slot.style.setProperty('--fy', OFFSET[p][1]);
      slot.style.animationDelay = `${k * 160}ms`;
    }
    board.append(slot);
  });

  // Arrow from the centre toward the player who won the trick.
  const arrow = document.createElement('div');
  arrow.className = 'win-arrow' + (animate ? ' pop' : '');
  arrow.style.setProperty('--angle', `${ARROW_ANGLE[pos[t.winner]]}deg`);
  arrow.innerHTML = '<span>➜</span>';
  if (animate) arrow.style.animationDelay = `${t.cards.length * 160 + 250}ms`;
  board.append(arrow);

  const forTeam = isTeams(s) ? (teamOf(t.winner) === teamOf(me) ? ' — your team' : ' — opponents') : '';
  $('replayWinner').innerHTML = `Won by <b>${nameOf(t.winner)}</b>${forTeam}`;
}

$('historyBtn').onclick = openReplay;
$('replayPrev').onclick = () => stepReplay(-1);
$('replayNext').onclick = () => stepReplay(1);
$('replayClose').onclick = () => $('replay').close();
$('replay').addEventListener('click', (e) => { if (e.target === $('replay')) $('replay').close(); });
document.addEventListener('keydown', (e) => {
  if (!$('replay').open) return;
  if (e.key === 'ArrowLeft') stepReplay(-1);
  if (e.key === 'ArrowRight') stepReplay(1);
});

function renderTable() {
  const s = state;
  const me = s.mySeat;
  const { seats, pos, n } = seating(s);
  const teams = isTeams(s);
  const noPlaysYet = !s.history.length && !s.currentTrick.length;

  if (deal.round !== s.round) {
    deal = {
      round: s.round,
      start: performance.now(),
      animate: (s.phase === 'bidding' && s.bids.every((b) => b === null)) || (teams && s.phase === 'trump'),
      fromIndex: 0, // only cards from this deal position on are animated
    };
  }
  // Omi: once trumps are called, the second 4 cards are dealt. Shift the clock so packet 2 starts now.
  if (teams && s.phase === 'playing' && noPlaysYet && deal.fromIndex === 0 && deal.round === s.round) {
    deal = { round: s.round, start: performance.now() - n * 220, animate: true, fromIndex: s.mode.packets[0] };
  }

  let statusTxt;
  if (teams) {
    const caller = s.seats[s.declarer].name;
    statusTxt = `${caller} ${s.trump ? 'called' : 'is calling'} trumps`;
  } else {
    statusTxt = s.declarer !== null ? `${s.seats[s.declarer].name} bid <b>${s.highBid}</b>` : (s.highBid ? `High bid <b>${s.highBid}</b>` : 'Bidding');
  }
  const teamScore = teams
    ? `<span class="team-score"><b class="us">Us ${s.teamScores[teamOf(me)]}</b> · <b class="them">Them ${s.teamScores[1 - teamOf(me)]}</b></span>`
    : '';
  const bonus = teams && s.bonus ? `<span class="bonus-pill">Draw bonus +${s.bonus}</span>` : '';
  $('topbar').innerHTML = `<span class="mode-tag">${s.mode.name}</span><span>Room <b>${s.code}</b></span><span>Round ${s.round}</span>${teamScore}<span>${statusTxt}</span>${trumpPill(s)}${bonus}<span class="tb-target">First to ${s.target}</span>`;

  $('board').classList.toggle('four', n === 4);
  $('trick').classList.toggle('four', n === 4);
  renderOpp($('oppLeft'), seats.left);
  renderOpp($('oppRight'), seats.right);
  if (n === 4) renderOpp($('oppTop'), seats.top);
  else $('oppTop').innerHTML = '';
  $('me').innerHTML = playerBox(me);

  renderTrick(s, pos);

  // Hand: shown in the order dealt (3-2-3) until the deal finishes, then sorted.
  const hand = $('hand');
  const sameRound = hand.dataset.round === String(s.round);
  const before = new Map(sameRound ? [...hand.children].map((el) => [el.dataset.card, el.getBoundingClientRect()]) : []);
  hand.dataset.round = s.round;
  hand.innerHTML = '';
  const myTurnToPlay = s.phase === 'playing' && s.turn === me;
  hand.classList.toggle('my-turn', myTurnToPlay);
  hand.style.setProperty('--n', Math.max(2, s.hand.length));
  const dealEnd = dealDelay(me, Math.max(0, s.dealOrder.length - 1)) + 450 + SORT_PAUSE;
  const sinceDeal = performance.now() - deal.start;
  const stillDealing = deal.animate && !REDUCED_MOTION && sinceDeal < dealEnd;
  clearTimeout(sortTimer);
  if (stillDealing) sortTimer = setTimeout(() => state && state.phase !== 'lobby' && renderTable(), dealEnd - sinceDeal + 20);
  // While dealing: cards already sorted stay sorted; newly dealt cards are added in deal order.
  let order = s.hand;
  if (stillDealing) {
    const earlier = new Set(s.dealOrder.slice(0, deal.fromIndex));
    order = [...s.hand.filter((c) => earlier.has(c)), ...s.dealOrder.slice(deal.fromIndex).filter((c) => s.hand.includes(c))];
  }
  const count = order.length;
  const mid = (count - 1) / 2;
  const tilt = Math.min(5, 34 / Math.max(count, 1)); // degrees between neighbours
  const drop = count > 10 ? 0.9 : 1.6; // how fast the ends of the fan dip (px)
  order.forEach((card, i) => {
    const legal = s.legal.includes(card);
    const el = cardEl(card, {
      onClick: myTurnToPlay ? () => tapCard(card) : undefined,
      disabled: myTurnToPlay && !legal,
      trump: s.trump,
    });
    const d = i - mid;
    el.style.setProperty('--rot', `${(d * tilt).toFixed(2)}deg`);
    el.style.setProperty('--arc', `${(d * d * drop).toFixed(1)}px`);
    if (noPlaysYet) animateDeal(el, me, s.dealOrder.indexOf(card));
    hand.append(el);
  });
  // Slide cards that changed position (sorting, or closing the gap after a play).
  if (!REDUCED_MOTION) {
    for (const el of hand.children) {
      const r0 = before.get(el.dataset.card);
      if (!r0) continue;
      const r1 = el.getBoundingClientRect();
      const dx = r0.left - r1.left;
      const dy = r0.top - r1.top;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
          { duration: 450, easing: 'cubic-bezier(.2,.8,.3,1)' });
      }
    }
  }
  prevTricks = [...s.tricks];

  renderActions();
  renderHistory(s);

  renderLog(s);
}

// ---- Game log ----
const escapeHtml = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function formatLog(line, s) {
  return escapeHtml(line)
    .replace(/\{p(\d)\}/g, (_, n) => `<b>${escapeHtml(Number(n) === s.mySeat ? 'You' : (s.seats[n] ? s.seats[n].name : 'Seat ' + (Number(n) + 1)))}</b>`)
    .replace(/\{t(S|H|D|C|NT)\}/g, (_, t) => (t === 'NT'
      ? '<b>no trumps</b>'
      : `<b>${SUIT_NAME[t]} <span class="${RED.has(t) ? 'redtxt' : 'blacktxt'}">${SYM[t]}</span></b>`));
}

function renderLog(s) {
  // Newest first; a divider marks the start of each round.
  $('log').innerHTML = [...s.log].reverse().map((l) => {
    const cls = /^Round \d+:/.test(l) ? ' class="round-start"' : '';
    return `<li${cls}>${formatLog(l, s)}</li>`;
  }).join('');
}

$('logBtn').onclick = () => { if (state && state.log) renderLog(state); $('logDialog').showModal(); };
$('logClose').onclick = () => $('logDialog').close();
$('logDialog').addEventListener('click', (e) => { if (e.target === $('logDialog')) $('logDialog').close(); });

function renderActions() {
  const s = state;
  const me = s.mySeat;
  const a = $('actions');
  a.innerHTML = '';
  const btn = (label, fn, cls = '') => {
    const b = document.createElement('button');
    b.innerHTML = label;
    b.className = cls;
    b.onclick = fn;
    a.append(b);
    return b;
  };
  const msg = (html) => {
    const d = document.createElement('div');
    d.className = 'msg';
    d.innerHTML = html;
    a.append(d);
  };

  if (s.phase === 'bidding') {
    if (s.turn === me) {
      msg(`How many of the ${s.mode.handSize} tricks can you take?`);
      const group = document.createElement('div');
      group.className = 'bid-group';
      for (const v of s.validBids) group.append(btn(String(v), () => socket.emit('bid', v), 'primary bid-btn'));
      a.append(group);
      const sep = document.createElement('div');
      sep.className = 'bid-sep';
      sep.textContent = 'or';
      a.append(sep);
      btn('Pass', () => socket.emit('bid', 0), 'pass-btn');
    } else msg(`Waiting for ${s.seats[s.turn].name} to bid…`);
  } else if (s.phase === 'trump' && isTeams(s)) {
    if (s.turn === me) {
      msg('<b>You got the first cards.</b> Look at your 4 cards and call trumps:');
      for (const t of ['S', 'H', 'D', 'C']) btn(`<span class="${RED.has(t) ? 'redtxt' : ''}">${SYM[t]}</span>`, () => socket.emit('trump', t), 'suit');
    } else {
      const who = s.seats[s.turn].name;
      const side = teamOf(s.turn) === teamOf(me) ? 'your partner' : 'the other team';
      msg(`${who} (${side}) is calling trumps…`);
    }
  } else if (s.phase === 'trump') {
    if (s.turn === me) {
      msg(`You won the bid with ${s.highBid}. Choose trumps:`);
      for (const t of ['S', 'H', 'D', 'C']) btn(`<span class="${RED.has(t) ? 'redtxt' : ''}">${SYM[t]}</span>`, () => socket.emit('trump', t), 'suit');
      btn('No trumps', () => socket.emit('trump', 'NT'));
    } else msg(`${s.seats[s.turn].name} won the bid with ${s.highBid} and is choosing trumps…`);
  } else if (s.phase === 'playing' && isTeams(s)) {
    const us = teamOf(me);
    const t = [s.tricks[0] + s.tricks[2], s.tricks[1] + s.tricks[3]];
    msg(s.turn === me ? turnMsg() : `Waiting for ${s.seats[s.turn].name}…`);
    msg(`Tricks — <b class="us">Us ${t[us]}</b> · <b class="them">Them ${t[1 - us]}</b> (5 wins)`);
  } else if (s.phase === 'playing') {
    const need = s.highBid;
    const got = s.tricks[s.declarer];
    msg(s.turn === me ? turnMsg() : `Waiting for ${s.seats[s.turn].name}…`);
    msg(`${s.seats[s.declarer].name}: ${got}/${need} tricks`);
  } else if (s.phase === 'roundEnd' || s.phase === 'gameOver') {
    const r = s.roundResult;
    if (isTeams(s)) {
      const us = teamOf(me);
      const tt = r.teamTricks;
      const score = `${tt[us]}–${tt[1 - us]}`;
      if (r.kind === 'draw') {
        msg(`<b>Draw</b> (4–4). No points — the next hand is worth <b>+${r.nextBonus}</b> extra.`);
      } else {
        const winners = r.team === us ? 'Your team' : 'The other team';
        const why = {
          sweep: 'took <b>all 8 tricks</b>',
          callerWon: 'called trumps and won',
          callerLost: 'beat the trump callers',
        }[r.kind];
        const bonus = r.bonus ? ` (incl. +${r.bonus} draw bonus)` : '';
        msg(`<b>${winners}</b> ${why} ${score} — <b>+${r.points}</b>${bonus}.`);
      }
    } else if (r.abandoned) {
      msg(`<b>Round abandoned</b>: nobody could take ${s.mode.minBid} of ${s.mode.handSize}. No points change.`);
    } else {
      const who = s.seats[r.declarer].name;
      const outcome = r.made
        ? `made it (<b>+${r.points}</b>)`
        : `went down. ${r.scorers.map((p) => s.seats[p].name).join(' & ')} get <b>+${r.points}</b> each`;
      msg(`<b>${who}</b> bid ${r.bid}, took ${r.declarerTricks} — ${outcome}.`);
      if (s.phase === 'roundEnd' && Math.max(...s.seats.map((p) => p.score)) >= s.target) {
        msg('Tied at the top — play on until someone is ahead.');
      }
    }
    if (s.phase === 'gameOver') {
      if (isTeams(s)) {
        const names = `${s.seats[s.winnerTeam].name} & ${s.seats[s.winnerTeam + 2].name}`;
        msg(s.winnerTeam === teamOf(me) ? `🏆 <b>Your team wins!</b> (${names})` : `🏆 <b>${names}</b> win the game.`);
      } else {
        msg(`🏆 <b>${s.seats[s.winner].name}</b> wins the game!`);
      }
      // Next game's settings.
      const opts = document.createElement('div');
      opts.className = 'next-options';
      opts.innerHTML = `<label>Next game <select class="next-mode">${Object.entries(MODES).map(([id, m]) =>
        `<option value="${id}"${id === s.nextMode ? ' selected' : ''}>${m.name}</option>`).join('')}</select></label>
        <label>Points to win <input type="number" min="3" max="50" value="${s.nextTarget}" /></label>
        <label>Bots <select class="next-level">${Object.entries(LEVELS).map(([id, label]) =>
        `<option value="${id}"${id === s.level ? ' selected' : ''}>${label}</option>`).join('')}</select></label>`;
      opts.querySelector('.next-mode').onchange = (e) => socket.emit('setOptions', { mode: e.target.value });
      opts.querySelector('.next-level').onchange = (e) => socket.emit('setOptions', { level: e.target.value });
      opts.querySelector('input').onchange = (e) => socket.emit('setOptions', { target: clampTarget(e.target.value) });
      a.append(opts);
      btn('Play again', () => socket.emit('start'), 'primary');
    } else {
      btn('Next round', () => socket.emit('nextRound'), 'primary');
    }
    btn('Leave', () => $('leave').onclick(), 'link');
  }
}
