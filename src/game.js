// Core rules for the 3-player bidding games. Pure logic, no I/O.

const SUITS = ['S', 'H', 'D', 'C'];
const RANKS = ['6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']; // index = strength
const TRUMPS = [...SUITS, 'NT'];

// Game modes. The smallest bid is "take minBid of the handSize tricks".
const MODES = {
  '5of8': { id: '5of8', name: 'Five of Eight', players: 3, ranks: ['9', '10', 'J', 'Q', 'K', 'A'], handSize: 8, minBid: 5, packets: [3, 2, 3] },
  '7of12': { id: '7of12', name: 'Seven of Twelve', players: 3, ranks: RANKS, handSize: 12, minBid: 7, packets: [4, 4, 4] },
};
const DEFAULT_MODE = '5of8';
const TARGET_MIN = 3;
const TARGET_MAX = 50;
// Kept for the original mode's callers and tests.
const { minBid: MIN_BID, handSize: MAX_BID, packets: DEAL_PACKETS } = MODES['5of8'];

const suitOf = (card) => card.slice(-1);
const rankOf = (card) => card.slice(0, -1);
const strength = (card) => RANKS.indexOf(rankOf(card));

function makeDeck(ranks = MODES[DEFAULT_MODE].ranks) {
  const deck = [];
  for (const s of SUITS) for (const r of ranks) deck.push(r + s);
  return deck;
}

function shuffle(arr, rng = Math.random) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Points for a bid: the bidder gets winPoints if they make it; if they fail, each
// defender gets lossPoints (the bidder loses nothing). Each step up adds 1 to both.
// Five of Eight: 5→2/1 … 8→5/4.  Seven of Twelve: 7→2/1 … 12→7/6.
const winPoints = (bid, minBid = MIN_BID) => bid - minBid + 2;
const lossPoints = (bid, minBid = MIN_BID) => bid - minBid + 1;

// Does `card` beat `best` given the suit led and the trump suit?
function beats(card, best, ledSuit, trump) {
  const cs = suitOf(card);
  const bs = suitOf(best);
  if (cs === bs) return strength(card) > strength(best);
  if (trump !== 'NT' && cs === trump) return true;
  return false;
}

function trickWinner(trick, trump) {
  const ledSuit = suitOf(trick[0].card);
  let win = trick[0];
  for (const play of trick.slice(1)) {
    if (beats(play.card, win.card, ledSuit, trump)) win = play;
  }
  return win.seat;
}

function sortHand(hand) {
  return [...hand].sort((a, b) => {
    const ds = SUITS.indexOf(suitOf(a)) - SUITS.indexOf(suitOf(b));
    return ds !== 0 ? ds : strength(b) - strength(a);
  });
}

class Game {
  constructor({ mode = DEFAULT_MODE, target = 10, rng = Math.random, firstSeat = 0 } = {}) {
    if (!MODES[mode]) throw new Error('Unknown game mode');
    this.mode = MODES[mode];
    this.players = 3;
    this.target = target;
    this.rng = rng;
    this.scores = [0, 0, 0];
    this.firstSeat = firstSeat; // the player who gets the first card ("A")
    this.round = 0;
    this.phase = 'waiting';
    this.winner = null;
    this.log = [];
  }

  addLog(msg) {
    this.log.push(msg);
    if (this.log.length > 50) this.log.shift();
  }

  // The two defenders are a team; the declarer plays alone.
  isTeammate(a, b) { return a !== b && a !== this.declarer && b !== this.declarer; }

  scoreOf(seat) { return this.scores[seat]; }

  visibleHand(seat) { return [...this.hands[seat]]; }

  startRound() {
    if (this.phase === 'gameOver') throw new Error('Game is over');
    this.round++;
    const deck = shuffle(makeDeck(this.mode.ranks), this.rng);
    this.hands = [[], [], []];
    // Deal in packets (3-2-3 or 4-4-4), starting with the first-card player.
    let next = 0;
    for (const packet of this.mode.packets) {
      for (let p = 0; p < 3; p++) {
        const seat = (this.firstSeat + p) % 3;
        for (let k = 0; k < packet; k++) this.hands[seat].push(deck[next++]);
      }
    }
    this.dealOrder = this.hands.map((h) => [...h]);
    this.history = []; // completed tricks this round
    this.phase = 'bidding';
    this.bids = [null, null, null]; // null = not yet acted, 0 = pass, n = bid
    this.passed = [false, false, false];
    this.highBid = 0;
    this.highBidder = null;
    this.declarer = null;
    this.trump = null;
    this.tricks = [0, 0, 0];
    this.currentTrick = [];
    this.lastTrick = null;
    this.played = [];
    this.roundResult = null;
    this.turn = this.firstSeat;
    // {pN} = player name of seat N, {tX} = trump X; the client fills these in.
    this.addLog(`Round ${this.round}: {p${this.firstSeat}} gets the first card.`);
  }

  validBids() {
    const min = Math.max(this.mode.minBid, this.highBid + 1);
    const out = [];
    for (let b = min; b <= this.mode.handSize; b++) out.push(b);
    return out;
  }

  // value 0 = pass
  bid(seat, value) {
    if (this.phase !== 'bidding') throw new Error('Not in bidding phase');
    if (seat !== this.turn) throw new Error('Not your turn');
    if (value === 0) {
      this.passed[seat] = true;
      this.bids[seat] = 0;
    } else {
      if (!this.validBids().includes(value)) throw new Error('Invalid bid');
      this.bids[seat] = value;
      this.highBid = value;
      this.highBidder = seat;
    }

    const active = [0, 1, 2].filter((s) => !this.passed[s]);
    if (this.highBidder === null && active.length === 0) {
      // Nobody bid: the round is abandoned with no score change.
      this.addLog(`Round ${this.round} abandoned: nobody bid.`);
      this.roundResult = { abandoned: true };
      this.phase = 'roundEnd';
      return;
    }
    if (this.highBidder !== null && (this.highBid === this.mode.handSize || (active.length === 1 && active[0] === this.highBidder))) {
      this.declarer = this.highBidder;
      this.phase = 'trump';
      this.turn = this.declarer;
      return;
    }
    let next = (seat + 1) % 3;
    while (this.passed[next]) next = (next + 1) % 3;
    this.turn = next;
  }

  chooseTrump(seat, suit) {
    if (this.phase !== 'trump') throw new Error('Not choosing trump');
    if (seat !== this.declarer) throw new Error('Only the declarer picks trump');
    if (!TRUMPS.includes(suit)) throw new Error('Invalid trump');
    this.trump = suit;
    this.addLog(`{p${seat}} won the bid with ${this.highBid} and chose {t${suit}}.`);
    this.phase = 'playing';
    this.turn = this.firstSeat; // first-card player always leads
  }

  legalCards(seat) {
    if (this.phase !== 'playing' || seat !== this.turn) return [];
    const hand = this.hands[seat];
    if (this.currentTrick.length === 0) return [...hand];
    const led = suitOf(this.currentTrick[0].card);
    const follow = hand.filter((c) => suitOf(c) === led);
    return follow.length ? follow : [...hand];
  }

  play(seat, card) {
    if (this.phase !== 'playing') throw new Error('Not in playing phase');
    if (seat !== this.turn) throw new Error('Not your turn');
    if (!this.legalCards(seat).includes(card)) throw new Error('Illegal card');
    this.hands[seat] = this.hands[seat].filter((c) => c !== card);
    this.currentTrick.push({ seat, card });
    this.played.push(card);

    if (this.currentTrick.length < 3) {
      this.turn = (seat + 1) % 3;
      return;
    }

    const winner = trickWinner(this.currentTrick, this.trump);
    this.tricks[winner]++;
    this.lastTrick = { cards: this.currentTrick, winner };
    this.history.push(this.lastTrick);
    this.currentTrick = [];
    this.turn = winner;

    const declTricks = this.tricks[this.declarer];
    const defTricks = this.tricks.reduce((a, b) => a + b, 0) - declTricks;
    if (declTricks >= this.highBid) this.endRound(true);
    else if (defTricks > this.mode.handSize - this.highBid) this.endRound(false);
  }

  endRound(made) {
    const d = this.declarer;
    const { minBid } = this.mode;
    const points = made ? winPoints(this.highBid, minBid) : lossPoints(this.highBid, minBid);
    const scorers = made ? [d] : [0, 1, 2].filter((p) => p !== d);
    for (const p of scorers) this.scores[p] += points;
    this.roundResult = { declarer: d, bid: this.highBid, made, points, scorers, declarerTricks: this.tricks[d] };
    this.addLog(`{p${d}} took ${this.tricks[d]} of ${this.highBid} and ${made ? `made it (+${points})` : `went down. ${scorers.map((p) => `{p${p}}`).join(' & ')} get +${points} each`}.`);
    // Both defenders can reach the target together: highest score wins, a tie plays on.
    const best = Math.max(...this.scores);
    const leaders = [0, 1, 2].filter((p) => this.scores[p] === best);
    if (best >= this.target && leaders.length === 1) {
      this.phase = 'gameOver';
      this.winner = leaders[0];
    } else {
      this.phase = 'roundEnd';
    }
  }

  nextRound() {
    if (this.phase !== 'roundEnd') throw new Error('Round not finished');
    this.firstSeat = (this.firstSeat + 1) % 3;
    this.startRound();
  }
}

module.exports = {
  Game, SUITS, RANKS, TRUMPS, MIN_BID, MAX_BID, DEAL_PACKETS, MODES, DEFAULT_MODE, TARGET_MIN, TARGET_MAX,
  suitOf, rankOf, strength, beats, trickWinner, sortHand, makeDeck, shuffle, winPoints, lossPoints,
};
