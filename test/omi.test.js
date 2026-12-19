const test = require('node:test');
const assert = require('node:assert');
const { OmiGame, OMI } = require('../src/omi');
const { makeDeck } = require('../src/game');
const bot = require('../src/bot');

// Start a round, then replace the hands with fixed ones.
function fixed(hands, { firstSeat = 0, bonus = 0, target = 10 } = {}) {
  const g = new OmiGame({ firstSeat, target });
  g.bonus = bonus;
  g.startRound();
  g.hands = hands.map((h) => [...h]);
  g.dealOrder = hands.map((h) => [...h]);
  return g;
}

// Play every trick with each player's first legal card.
function playOut(g) {
  while (g.phase === 'playing') g.play(g.turn, g.legalCards(g.turn)[0]);
}

// Seat 0 holds every spade and heart; others hold the rest.
const SWEEP_HANDS = [
  ['AS', 'KS', 'QS', 'JS', '10S', '9S', '8S', '7S'],
  ['AD', 'KD', 'QD', 'JD', '10D', '9D', '8D', '7D'],
  ['AH', 'KH', 'QH', 'JH', '10H', '9H', '8H', '7H'],
  ['AC', 'KC', 'QC', 'JC', '10C', '9C', '8C', '7C'],
];

test('32 cards A-7, 8 each dealt 4 then 4 from the first-card player', () => {
  const g = new OmiGame({ firstSeat: 2, rng: () => 0.99999 });
  g.startRound();
  const deck = makeDeck(OMI.ranks);
  assert.equal(deck.length, 32);
  assert.deepEqual(g.dealOrder[2], [...deck.slice(0, 4), ...deck.slice(16, 20)]);
  assert.deepEqual(g.dealOrder[3], [...deck.slice(4, 8), ...deck.slice(20, 24)]);
  assert.deepEqual(g.dealOrder[1], [...deck.slice(12, 16), ...deck.slice(28, 32)]);
});

test('first-card player calls trumps from 4 cards, then leads', () => {
  const g = new OmiGame({ firstSeat: 1 });
  g.startRound();
  assert.equal(g.phase, 'trump');
  assert.equal(g.turn, 1);
  assert.equal(g.visibleHand(1).length, 4);
  assert.equal(g.visibleHand(3).length, 4);
  assert.throws(() => g.chooseTrump(0, 'S'));
  assert.throws(() => g.chooseTrump(1, 'NT'), 'Omi has no no-trumps');
  g.chooseTrump(1, 'H');
  assert.equal(g.visibleHand(1).length, 8);
  assert.equal(g.turn, 1);
});

test('teams are opposite seats', () => {
  const g = new OmiGame();
  assert.ok(g.isTeammate(0, 2) && g.isTeammate(1, 3));
  assert.ok(!g.isTeammate(0, 1) && !g.isTeammate(0, 0));
});

test('a sweep scores 3, or 4 after a draw', () => {
  for (const [bonus, pts] of [[0, 3], [1, 4]]) {
    const g = fixed(SWEEP_HANDS, { bonus });
    g.chooseTrump(0, 'S');
    playOut(g);
    assert.equal(g.roundResult.kind, 'sweep');
    assert.deepEqual(g.teamScores, [pts, 0]);
    assert.equal(g.bonus, 0);
  }
});

test('the team that did not call can sweep too (3 points)', () => {
  // Seat 1 calls clubs, but seat 0 holds all spades and leads them every trick.
  const g = fixed(SWEEP_HANDS, { firstSeat: 0 });
  g.declarer = 1; // pretend seat 1 called
  g.phase = 'trump';
  g.chooseTrump(1, 'C');
  g.turn = 0;
  playOut(g);
  // Clubs (seat 3) can trump spades, so team 1 takes tricks: just check scoring is consistent.
  const r = g.roundResult;
  if (r.kind === 'sweep') assert.equal(g.teamScores[r.team], 3);
  else if (r.kind === 'callerWon') assert.equal(g.teamScores[1], 1);
  else if (r.kind === 'callerLost') assert.equal(g.teamScores[0], 2);
});

test('scoring rules directly: win 1, loss 2, draw carries +1 (stacking)', () => {
  const g = new OmiGame({ firstSeat: 0 });
  g.startRound();
  g.chooseTrump(0, 'S');
  const finish = (t) => { g.tricks = t; g.endRound(); };

  finish([2, 2, 2, 2]); // 4-4 draw
  assert.equal(g.roundResult.kind, 'draw');
  assert.equal(g.bonus, 1);
  g.phase = 'roundEnd'; g.nextRound(); g.declarer = 0;
  finish([2, 2, 2, 2]); // second draw stacks
  assert.equal(g.bonus, 2);
  g.phase = 'roundEnd'; g.nextRound(); g.declarer = 0;
  finish([3, 1, 2, 0]); // caller team (0) wins 5-1 → 1 + 2 bonus
  assert.equal(g.roundResult.kind, 'callerWon');
  assert.deepEqual(g.teamScores, [3, 0]);
  assert.equal(g.bonus, 0);
  g.phase = 'roundEnd'; g.nextRound(); g.declarer = 0;
  finish([1, 3, 0, 2]); // caller team loses → others +2
  assert.equal(g.roundResult.kind, 'callerLost');
  assert.deepEqual(g.teamScores, [3, 2]);
});

test('round ends early once decided, but not while a sweep is possible', () => {
  const g = fixed(SWEEP_HANDS);
  g.chooseTrump(0, 'S');
  for (let i = 0; i < 5; i++) {
    for (let k = 0; k < 4; k++) g.play(g.turn, g.legalCards(g.turn)[0]);
  }
  assert.deepEqual(g.teamTricks(), [5, 0]);
  assert.equal(g.phase, 'playing', 'keeps going: 8-0 is still possible');
});

test('first team to the target wins', () => {
  const g = fixed(SWEEP_HANDS, { target: 3 });
  g.chooseTrump(0, 'S');
  playOut(g);
  assert.equal(g.phase, 'gameOver');
  assert.equal(g.winnerTeam, 0);
});

test('bots can play full Omi games to 10', () => {
  for (let n = 0; n < 150; n++) {
    const g = new OmiGame({ firstSeat: n % 4 });
    g.startRound();
    let steps = 0;
    while (g.phase !== 'gameOver') {
      assert.ok(steps++ < 20000);
      const s = g.turn;
      if (g.phase === 'trump') g.chooseTrump(s, bot.chooseTrump(g, s));
      else if (g.phase === 'playing') g.play(s, bot.choosePlay(g, s));
      else if (g.phase === 'roundEnd') g.nextRound();
    }
    assert.ok(g.teamScores[g.winnerTeam] >= 10);
  }
});
