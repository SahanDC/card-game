const test = require('node:test');
const assert = require('node:assert');
const { Game, trickWinner, winPoints, lossPoints, MODES } = require('../src/game');
const bot = require('../src/bot');

function fixedGame(hands, firstSeat = 0) {
  const g = new Game({ firstSeat });
  g.startRound();
  g.hands = hands.map((h) => [...h]);
  return g;
}

test('deal gives 8 cards each from a 24-card deck', () => {
  const g = new Game();
  g.startRound();
  const all = g.hands.flat();
  assert.equal(all.length, 24);
  assert.equal(new Set(all).size, 24);
  for (const h of g.hands) assert.equal(h.length, 8);
});

test('deal goes 3, 2, 3 starting with the first-card player', () => {
  const g = new Game({ firstSeat: 1, rng: () => 0.99999 }); // rng that leaves the deck unshuffled
  g.startRound();
  const deck = require('../src/game').makeDeck();
  const take = (...ranges) => ranges.flatMap(([a, b]) => deck.slice(a, b));
  // Order of turns: seat 1, seat 2, seat 0
  assert.deepEqual(g.dealOrder[1], take([0, 3], [9, 11], [15, 18]));
  assert.deepEqual(g.dealOrder[2], take([3, 6], [11, 13], [18, 21]));
  assert.deepEqual(g.dealOrder[0], take([6, 9], [13, 15], [21, 24]));
});

test('completed tricks are kept in the round history', () => {
  const g = new Game({ firstSeat: 0 });
  g.startRound();
  g.bid(0, 8);
  g.chooseTrump(0, 'NT');
  for (let i = 0; i < 3; i++) g.play(g.turn, g.legalCards(g.turn)[0]);
  assert.equal(g.history.length, 1);
  assert.equal(g.history[0].cards.length, 3);
});

test('scoring table', () => {
  assert.deepEqual([5, 6, 7, 8].map((b) => winPoints(b, 5)), [2, 3, 4, 5]);
  assert.deepEqual([5, 6, 7, 8].map((b) => lossPoints(b, 5)), [1, 2, 3, 4]);
});

test('bidding: A passes, B bids, C passes -> B declares', () => {
  const g = new Game({ firstSeat: 0 });
  g.startRound();
  g.bid(0, 0);
  g.bid(1, 5);
  g.bid(2, 0);
  assert.equal(g.phase, 'trump');
  assert.equal(g.declarer, 1);
});

test('bidding: highest number wins, A still leads first', () => {
  const g = new Game({ firstSeat: 0 });
  g.startRound();
  g.bid(0, 5);
  g.bid(1, 6);
  g.bid(2, 0);
  assert.equal(g.turn, 0); // back to A, who may raise or pass
  assert.throws(() => g.bid(0, 6));
  g.bid(0, 0);
  assert.equal(g.declarer, 1);
  assert.equal(g.highBid, 6);
  g.chooseTrump(1, 'H');
  assert.equal(g.turn, 0, 'first-card player leads the first trick');
});

test('bid of 8 ends bidding immediately', () => {
  const g = new Game({ firstSeat: 2 });
  g.startRound();
  g.bid(2, 8);
  assert.equal(g.phase, 'trump');
  assert.equal(g.declarer, 2);
});

test('all pass -> round abandoned, no score change, next round moves on', () => {
  const g = new Game({ firstSeat: 0 });
  g.startRound();
  g.bid(0, 0);
  g.bid(1, 0);
  g.bid(2, 0);
  assert.equal(g.phase, 'roundEnd');
  assert.deepEqual(g.roundResult, { abandoned: true });
  assert.deepEqual(g.scores, [0, 0, 0]);
  g.nextRound();
  assert.equal(g.phase, 'bidding');
  assert.equal(g.firstSeat, 1);
  assert.equal(g.round, 2);
});

test('trick winner: trump beats led suit, else highest of led suit', () => {
  assert.equal(trickWinner([{ seat: 0, card: 'AS' }, { seat: 1, card: '9H' }, { seat: 2, card: 'KS' }], 'H'), 1);
  assert.equal(trickWinner([{ seat: 0, card: 'QS' }, { seat: 1, card: 'AH' }, { seat: 2, card: 'KS' }], 'NT'), 2);
  assert.equal(trickWinner([{ seat: 0, card: '10D' }, { seat: 1, card: 'JD' }, { seat: 2, card: 'AC' }], 'S'), 1);
});

test('must follow suit', () => {
  const g = fixedGame([
    ['AS', 'KS', 'QS', 'JS', '10S', '9S', 'AH', 'KH'],
    ['QH', 'JH', '10H', '9H', 'AD', 'KD', 'QD', 'JD'],
    ['10D', '9D', 'AC', 'KC', 'QC', 'JC', '10C', '9C'],
  ]);
  g.bid(0, 8);
  g.chooseTrump(0, 'S');
  g.play(0, 'AH');
  assert.deepEqual(g.legalCards(1).sort(), ['10H', '9H', 'JH', 'QH'].sort());
  assert.throws(() => g.play(1, 'AD'));
});

test('declarer making the bid scores and the round ends early', () => {
  const g = fixedGame([
    ['AS', 'KS', 'QS', 'JS', '10S', '9S', 'AH', 'KH'],
    ['QH', 'JH', '10H', '9H', 'AD', 'KD', 'QD', 'JD'],
    ['10D', '9D', 'AC', 'KC', 'QC', 'JC', '10C', '9C'],
  ]);
  g.bid(0, 5);
  g.bid(1, 0);
  g.bid(2, 0);
  g.chooseTrump(0, 'S');
  for (let i = 0; i < 5; i++) {
    g.play(0, g.legalCards(0)[0]);
    g.play(1, g.legalCards(1)[0]);
    g.play(2, g.legalCards(2)[0]);
  }
  assert.equal(g.phase, 'roundEnd');
  assert.deepEqual(g.scores, [2, 0, 0]);
});

test('Seven of Twelve: 36 cards A-6, 12 each dealt 4-4-4', () => {
  const g = new Game({ mode: '7of12', firstSeat: 0, rng: () => 0.99999 });
  g.startRound();
  const deck = require('../src/game').makeDeck(MODES['7of12'].ranks);
  assert.equal(deck.length, 36);
  assert.ok(deck.includes('6S') && deck.includes('AC'));
  const take = (...ranges) => ranges.flatMap(([a, b]) => deck.slice(a, b));
  assert.deepEqual(g.dealOrder[0], take([0, 4], [12, 16], [24, 28]));
  assert.deepEqual(g.dealOrder[1], take([4, 8], [16, 20], [28, 32]));
  assert.deepEqual(g.dealOrder[2], take([8, 12], [20, 24], [32, 36]));
});

test('Seven of Twelve: bids 7-12 and scoring', () => {
  const g = new Game({ mode: '7of12' });
  g.startRound();
  assert.deepEqual(g.validBids(), [7, 8, 9, 10, 11, 12]);
  assert.deepEqual([7, 8, 9, 10, 11, 12].map((b) => winPoints(b, 7)), [2, 3, 4, 5, 6, 7]);
  assert.deepEqual([7, 8, 9, 10, 11, 12].map((b) => lossPoints(b, 7)), [1, 2, 3, 4, 5, 6]);
  g.bid(0, 12);
  assert.equal(g.phase, 'trump', 'a bid of 12 ends the bidding');
});

test('Seven of Twelve: defenders setting the bid ends the round', () => {
  const g = new Game({ mode: '7of12', firstSeat: 0 });
  g.startRound();
  g.bid(0, 7);
  g.bid(1, 0);
  g.bid(2, 0);
  g.chooseTrump(0, 'NT');
  while (g.phase === 'playing') g.play(g.turn, g.legalCards(g.turn)[0]);
  const r = g.roundResult;
  assert.equal(r.points, r.made ? 2 : 1);
  assert.deepEqual(g.scores, r.made ? [2, 0, 0] : [0, 1, 1]);
  if (!r.made) assert.equal(g.tricks[1] + g.tricks[2], 6, 'ends as soon as defenders take 6 of 12');
});

// Finish a round directly with given starting scores.
function finish(scores, { bid, made, declarer = 0 }) {
  const g = new Game({ target: 10 });
  g.startRound();
  Object.assign(g, { scores: [...scores], declarer, highBid: bid, phase: 'playing' });
  g.endRound(made);
  return g;
}

test('failed bid: each defender gets the points, the bidder loses nothing', () => {
  for (const [bid, pts] of [[5, 1], [6, 2], [7, 3], [8, 4]]) {
    assert.deepEqual(finish([3, 0, 1], { bid, made: false }).scores, [3, pts, 1 + pts]);
  }
  assert.deepEqual(finish([3, 0, 1], { bid: 8, made: true }).scores, [8, 0, 1]);
});

test('defenders can win; highest score wins and a tie plays on', () => {
  const one = finish([0, 9, 3], { bid: 5, made: false });
  assert.equal(one.phase, 'gameOver');
  assert.equal(one.winner, 1);
  assert.equal(finish([0, 8, 9], { bid: 6, made: false }).winner, 2);
  const tie = finish([0, 9, 9], { bid: 5, made: false });
  assert.equal(tie.phase, 'roundEnd');
  assert.equal(tie.winner, null);
});

test('target score is configurable', () => {
  const g = new Game({ target: 3, firstSeat: 0 });
  g.startRound();
  g.hands = [
    ['AS', 'KS', 'QS', 'JS', '10S', '9S', 'AH', 'KH'],
    ['QH', 'JH', '10H', '9H', 'AD', 'KD', 'QD', 'JD'],
    ['10D', '9D', 'AC', 'KC', 'QC', 'JC', '10C', '9C'],
  ];
  g.bid(0, 6);
  g.bid(1, 0);
  g.bid(2, 0);
  g.chooseTrump(0, 'S');
  while (g.phase === 'playing') g.play(g.turn, g.legalCards(g.turn)[0]);
  assert.equal(g.phase, 'gameOver');
  assert.equal(g.winner, 0);
});

for (const mode of ['5of8', '7of12']) test(`bots can play full ${mode} games to 10 without errors`, () => {
  for (let n = 0; n < 150; n++) {
    const g = new Game({ mode, firstSeat: n % 3 });
    g.startRound();
    let steps = 0;
    while (g.phase !== 'gameOver') {
      assert.ok(steps++ < 20000, 'game should finish');
      const s = g.turn;
      if (g.phase === 'bidding') g.bid(s, bot.chooseBid(g, s));
      else if (g.phase === 'trump') g.chooseTrump(s, bot.chooseTrump(g, s));
      else if (g.phase === 'playing') g.play(s, bot.choosePlay(g, s));
      else if (g.phase === 'roundEnd') g.nextRound();
    }
    assert.ok(g.scores[g.winner] >= 10);
  }
});
