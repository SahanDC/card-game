// Thinking for the Medium and Hard bots. The bot deals the cards it can't see in many
// random ways that fit what everyone at the table knows (including who has run out of a
// suit), plays each deal forward, and picks what works best on average.
// It never reads another player's hand: only hand sizes, which are public.
//
// Cards are numbers 0-35 (suit * 9 + strength). Hands are bitmasks, one per suit, so
// playing out a deal is fast.
const { SUITS, TRUMPS, RANKS, suitOf, strength, makeDeck, winPoints, lossPoints } = require('./game');

const R = RANKS.length;
const toId = (card) => SUITS.indexOf(suitOf(card)) * R + strength(card);
const toCard = (id) => RANKS[id % R] + SUITS[(id / R) | 0];
const trumpIndex = (t) => SUITS.indexOf(t); // -1 for no trumps
const high = (mask) => 31 - Math.clz32(mask);
const low = (mask) => 31 - Math.clz32(mask & -mask);

// ---- What the bot knows ----

// Suits each player has shown they don't have: out[seat][suit]
function shownOut(game) {
  const out = Array.from({ length: game.players }, () => [false, false, false, false]);
  for (const trick of [...game.history.map((t) => t.cards), game.currentTrick]) {
    if (!trick.length) continue;
    const led = SUITS.indexOf(suitOf(trick[0].card));
    for (const p of trick) if (SUITS.indexOf(suitOf(p.card)) !== led) out[p.seat][led] = true;
  }
  return out;
}

function makeDealer(game, seat, rng) {
  const mine = game.visibleHand(seat).map(toId);
  const known = new Set([...mine, ...game.played.map(toId)]);
  const unseen = makeDeck(game.mode.ranks).map(toId).filter((id) => !known.has(id));
  const need = game.hands.map((h, p) => h.length - (p === seat ? mine.length : 0));
  const out = shownOut(game);
  const n = game.players;

  function attempt(useOut) {
    const hands = new Array(n * 4).fill(0);
    for (const id of mine) hands[seat * 4 + ((id / R) | 0)] |= 1 << (id % R);
    const left = [...need];
    const cards = [...unseen];
    for (let i = cards.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    const canHold = (p, id) => !useOut || !out[p][(id / R) | 0];
    if (useOut) {
      // Place the cards that fit the fewest players first.
      const fits = (id) => need.reduce((k, c, p) => k + (c > 0 && canHold(p, id) ? 1 : 0), 0);
      cards.sort((a, b) => fits(a) - fits(b));
    }
    for (const id of cards) {
      let total = 0;
      for (let p = 0; p < n; p++) if (canHold(p, id)) total += left[p];
      if (!total) return null;
      let pick = rng() * total;
      let to = -1;
      for (let p = 0; p < n; p++) {
        if (!left[p] || !canHold(p, id)) continue;
        to = p;
        pick -= left[p];
        if (pick < 0) break;
      }
      left[to]--;
      hands[to * 4 + ((id / R) | 0)] |= 1 << (id % R);
    }
    return hands;
  }

  const anyOut = out.some((s) => s.some(Boolean));
  return () => {
    for (let i = 0; anyOut && i < 20; i++) {
      const hands = attempt(true);
      if (hands) return hands;
    }
    return attempt(false);
  };
}

// ---- Playing a deal forward ----
// st: { n, hands, side: [0|1 per seat], trump, turn, led, best, bestSeat, count, tricks: [side0, side1], left }
// Side 0 is the bidder (or the trump callers in Omi).

const copy = (st) => ({ ...st, hands: st.hands.slice(), tricks: st.tricks.slice() });

function put(st, suit, r) {
  const seat = st.turn;
  st.hands[seat * 4 + suit] &= ~(1 << r);
  if (st.count === 0) {
    st.led = suit;
    st.best = suit * R + r;
    st.bestSeat = seat;
  } else {
    const bs = (st.best / R) | 0;
    if (suit === bs ? r > st.best % R : suit === st.trump) {
      st.best = suit * R + r;
      st.bestSeat = seat;
    }
  }
  if (++st.count === st.n) {
    st.tricks[st.side[st.bestSeat]]++;
    st.turn = st.bestSeat;
    st.count = 0;
    st.left--;
  } else {
    st.turn = (seat + 1) % st.n;
  }
}

// Cards of a suit held by players other than `seat`.
function others(st, seat, suit) {
  let m = 0;
  for (let p = 0; p < st.n; p++) if (p !== seat) m |= st.hands[p * 4 + suit];
  return m;
}

// Cheapest card to throw away: low side cards first, keeping trumps and top cards.
function discard(st) {
  const h = st.turn * 4;
  let pick = -1;
  let cost = Infinity;
  for (let s = 0; s < 4; s++) {
    const m = st.hands[h + s];
    if (!m) continue;
    const r = low(m);
    const c = r + (s === st.trump ? 100 : 0) + (others(st, st.turn, s) >> r ? 0 : 20);
    if (c < cost) { cost = c; pick = s * R + r; }
  }
  return pick;
}

// A quick, sensible card for the player to move.
function quickCard(st) {
  const seat = st.turn;
  const h = seat * 4;
  if (st.count === 0) {
    const t = st.trump;
    if (t >= 0 && st.side[seat] === 0 && st.hands[h + t]) {
      // The bidder's side pulls trumps while it holds the top one.
      const out = others(st, seat, t);
      const top = high(st.hands[h + t]);
      if (out && !(out >> top)) return t * R + top;
    }
    let pick = -1;
    let score = -Infinity;
    for (let s = 0; s < 4; s++) {
      const m = st.hands[h + s];
      if (!m || s === t) continue;
      const top = high(m);
      const out = others(st, seat, s);
      const boss = !(out >> top);
      let len = 0;
      for (let x = m; x; x &= x - 1) len++;
      const v = boss ? 100 + (out ? 10 : 0) + len : len;
      if (v > score) { score = v; pick = s * R + (boss ? top : low(m)); }
    }
    return pick >= 0 ? pick : t * R + high(st.hands[h + t]);
  }

  const follow = st.hands[h + st.led];
  const bs = (st.best / R) | 0;
  const br = st.best % R;
  const last = st.count === st.n - 1;
  if (st.side[st.bestSeat] === st.side[seat] && (last || !(others(st, seat, bs) >> br))) {
    return follow ? st.led * R + low(follow) : discard(st);
  }
  if (follow) {
    if (bs !== st.led) return st.led * R + low(follow); // already trumped
    const win = (follow >> (br + 1)) << (br + 1);
    if (!win) return st.led * R + low(follow);
    if (last) return st.led * R + low(win);
    const top = high(win);
    return st.led * R + (others(st, seat, st.led) >> top ? low(win) : top);
  }
  if (st.trump >= 0) {
    const m = st.hands[h + st.trump];
    const win = bs === st.trump ? (m >> (br + 1)) << (br + 1) : m;
    if (win) return st.trump * R + low(win);
  }
  return discard(st);
}

function playOut(st) {
  while (st.left > 0) {
    const c = quickCard(st);
    put(st, (c / R) | 0, c % R);
  }
  return st.tricks;
}

// Perfect play by everyone, for the last few tricks. Returns the value for side 0.
function solve(st, value, decided, alpha, beta) {
  if (st.left === 0 || (st.count === 0 && decided(st.tricks))) return value(st.tricks);
  const h = st.turn * 4;
  const max = st.side[st.turn] === 0;
  const only = st.count && st.hands[h + st.led] ? st.led : -1;
  let best = max ? -Infinity : Infinity;
  for (let s = 0; s < 4; s++) {
    if (only >= 0 && s !== only) continue;
    const mine = st.hands[h + s];
    let live = others(st, st.turn, s);
    if (st.count && ((st.best / R) | 0) === s) live |= 1 << (st.best % R);
    let prev = -1;
    for (let m = mine; m; m &= m - 1) {
      const r = low(m);
      // Neighbouring cards with nothing live between them are the same card.
      const same = prev >= 0 && !(live & ((1 << r) - (1 << prev)));
      prev = r;
      if (same) continue;
      const next = copy(st);
      put(next, s, r);
      const v = solve(next, value, decided, alpha, beta);
      if (max) { if (v > best) best = v; if (best > alpha) alpha = best; }
      else { if (v < best) best = v; if (best < beta) beta = best; }
      if (alpha >= beta) return best;
    }
  }
  return best;
}

// ---- Decisions ----

const sidesFor = (game, declarer) =>
  game.hands.map((_, p) => (game.mode.teams ? (p % 2 === declarer % 2 ? 0 : 1) : (p === declarer ? 0 : 1)));

// How good a finished hand is for side 0. Extra tricks only break ties.
function scoring(game) {
  if (game.mode.teams) {
    const b = game.bonus;
    const size = game.mode.handSize;
    return {
      value: ([a, d]) => {
        const pts = a === d ? 0 : a === size ? 3 + b : d === size ? -3 - b : a > d ? 1 + b : -2 - b;
        return pts + 0.01 * a;
      },
      decided: ([a, d]) => (a >= 5 && d >= 1) || (d >= 5 && a >= 1),
    };
  }
  const bid = game.highBid;
  const size = game.mode.handSize;
  return {
    value: ([a]) => (a >= bid ? 1 : -1) + 0.01 * a,
    decided: ([a, d]) => a >= bid || d > size - bid,
  };
}

function newState(game, hands, declarer, trump, turn) {
  return {
    n: game.players, hands, side: sidesFor(game, declarer), trump, turn,
    led: 0, best: 0, bestSeat: 0, count: 0, tricks: [0, 0], left: game.mode.handSize,
  };
}

// Runs fn up to `samples` times, stopping early when the time budget is used up.
function repeat({ samples, budget }, fn) {
  const end = performance.now() + budget;
  let n = 0;
  while (n < samples && (n < 4 || performance.now() < end)) { fn(); n++; }
  return n;
}

function pickCard(game, seat, level, rng = Math.random) {
  const trump = trumpIndex(game.trump);
  // Cheap cards first, so a tie gives up the least.
  const legal = game.legalCards(seat).map(toId).sort((a, b) =>
    (((a / R) | 0) === trump) - (((b / R) | 0) === trump) || a % R - b % R);
  if (legal.length === 1) return toCard(legal[0]);

  const deal = makeDealer(game, seat, rng);
  const { value, decided } = scoring(game);
  const side = sidesFor(game, game.declarer);
  const sign = side[seat] === 0 ? 1 : -1;
  const exact = game.hands[seat].length <= level.solveAt[game.players];
  const tricks = [0, 0];
  game.tricks.forEach((t, p) => { tricks[side[p]] += t; });
  const total = legal.map(() => 0);

  repeat(level.play, () => {
    const st = newState(game, deal(), game.declarer, trump, seat);
    st.tricks = tricks;
    st.left = game.hands[seat].length;
    // Put the cards already on the table back into the trick.
    if (game.currentTrick.length) {
      st.turn = game.currentTrick[0].seat;
      for (const p of game.currentTrick) {
        const id = toId(p.card);
        put(st, (id / R) | 0, id % R);
      }
    }
    legal.forEach((id, i) => {
      const next = copy(st);
      put(next, (id / R) | 0, id % R);
      total[i] += sign * (exact ? solve(next, value, decided, -Infinity, Infinity) : value(playOut(next)));
    });
  });
  let best = 0;
  total.forEach((v, i) => { if (v > total[best] + 1e-9) best = i; });
  return toCard(legal[best]);
}

// For each trump: how often this hand takes at least k tricks playing alone.
function trickOdds(game, seat, level, rng) {
  const deal = makeDealer(game, seat, rng);
  const size = game.mode.handSize;
  const counts = TRUMPS.map(() => new Array(size + 1).fill(0));
  const n = repeat(level.bid, () => {
    const hands = deal();
    TRUMPS.forEach((t, i) => {
      const st = newState(game, hands.slice(), seat, trumpIndex(t), game.firstSeat);
      counts[i][playOut(st)[0]]++;
    });
  });
  return counts.map((c) => c.map((_, k) => c.slice(k).reduce((a, b) => a + b, 0) / n));
}

// The bid with the best expected gain, or 0 to pass.
function pickBid(game, seat, level, rng = Math.random) {
  const odds = trickOdds(game, seat, level, rng);
  const { minBid } = game.mode;
  let best = 0;
  let gain = level.minGain;
  for (const b of game.validBids()) {
    const p = Math.max(...odds.map((o) => o[b]));
    const v = p * winPoints(b, minBid) - (1 - p) * lossPoints(b, minBid);
    if (v > gain) { gain = v; best = b; }
  }
  return best;
}

function pickTrump(game, seat, level, rng = Math.random) {
  if (!game.mode.teams) {
    const odds = trickOdds(game, seat, level, rng).map((o) => o[game.highBid] + 0.01 * o.reduce((a, b) => a + b, 0));
    return TRUMPS[odds.indexOf(Math.max(...odds))];
  }
  // Omi: only the first 4 cards are known, so the bot's own next 4 are dealt at random too.
  const deal = makeDealer(game, seat, rng);
  const { value } = scoring(game);
  const total = SUITS.map(() => 0);
  repeat(level.bid, () => {
    const hands = deal();
    SUITS.forEach((_, i) => { total[i] += value(playOut(newState(game, hands.slice(), seat, i, game.firstSeat))); });
  });
  return SUITS[total.indexOf(Math.max(...total))];
}

module.exports = { pickCard, pickBid, pickTrump };
