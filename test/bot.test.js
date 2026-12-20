const test = require('node:test');
const assert = require('node:assert');
const { createGame, MODES } = require('../src/modes');
const bot = require('../src/bot');

// Small repeatable random number generator.
function seeded(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function step(g, level, rng) {
  const s = g.turn;
  if (g.phase === 'bidding') g.bid(s, bot.chooseBid(g, s, level(s), rng));
  else if (g.phase === 'trump') g.chooseTrump(s, bot.chooseTrump(g, s, level(s), rng));
  else if (g.phase === 'playing') g.play(s, bot.choosePlay(g, s, level(s), rng));
  else g.nextRound();
}

// How many of `games` the bots at level a win, against bots at level b.
function duel(mode, a, b, games) {
  const rng = seeded(7);
  const n = MODES[mode].players;
  let wins = 0;
  for (let i = 0; i < games; i++) {
    const me = i % n;
    const isA = (s) => (n === 4 ? s % 2 === me % 2 : s === me);
    const g = createGame(mode, { target: 10, firstSeat: Math.floor(i / n) % n, rng });
    g.startRound();
    while (g.phase !== 'gameOver') step(g, (s) => (isA(s) ? a : b), rng);
    if (isA(g.winner)) wins++;
  }
  return wins / games;
}

for (const mode of Object.keys(MODES)) {
  const fair = MODES[mode].players === 4 ? 1 / 2 : 1 / 3;

  test(`${mode}: Medium beats Easy`, () => {
    assert.ok(duel(mode, 'medium', 'easy', 120) > fair + 0.1);
  });

  test(`${mode}: Hard beats Easy`, () => {
    assert.ok(duel(mode, 'hard', 'easy', 60) > fair + 0.15);
  });

  test(`${mode}: bots do not peek at hidden cards`, () => {
    // Swap cards between the other players in ways the bot can't know about: same decision.
    const swap = (g, seat) => {
      const [p, q] = g.hands.map((_, i) => i).filter((i) => i !== seat);
      [g.hands[p], g.hands[q]] = [g.hands[q], g.hands[p]];
      [g.dealOrder[p], g.dealOrder[q]] = [g.dealOrder[q], g.dealOrder[p]];
    };
    const unlimited = { samples: 20, budget: Infinity };
    const saved = { ...bot.LEVELS.hard };
    Object.assign(bot.LEVELS.hard, { play: unlimited, bid: unlimited });
    try {
      for (let i = 0; i < 30; i++) {
        const g = createGame(mode, { rng: seeded(i) });
        g.startRound();
        const decide = () => [
          g.phase === 'bidding' && bot.chooseBid(g, g.turn, 'hard', seeded(99)),
          g.phase === 'trump' && bot.chooseTrump(g, g.turn, 'hard', seeded(99)),
          g.phase === 'playing' && bot.choosePlay(g, g.turn, 'hard', seeded(99)),
        ];
        const same = () => {
          const before = decide();
          swap(g, g.turn);
          assert.deepEqual(decide(), before);
          swap(g, g.turn);
        };
        same();
        if (g.phase === 'bidding') { g.bid(0, 5 + (mode === '7of12' ? 2 : 0)); g.bid(1, 0); g.bid(2, 0); }
        same();
        g.chooseTrump(0, 'S');
        same();
      }
    } finally {
      Object.assign(bot.LEVELS.hard, saved);
    }
  });
}
