// Bot levels. Easy follows simple rules and is sometimes careless. Medium and Hard
// think ahead (see search.js); Hard looks at far more possible deals and plays the
// last few tricks perfectly.
const { SUITS, RANKS, TRUMPS, suitOf, strength, beats, trickWinner } = require('./game');
const { pickCard, pickBid, pickTrump } = require('./search');

// samples = deals to imagine per decision; budget = most time to spend (ms);
// solveAt = cards left in hand, by number of players, when play becomes exact.
const LEVELS = {
  easy: { name: 'Easy', careless: 0.25 },
  medium: {
    name: 'Medium', minGain: 0, solveAt: { 3: 0, 4: 0 },
    play: { samples: 6, budget: 30 }, bid: { samples: 40, budget: 40 },
  },
  hard: {
    name: 'Hard', minGain: 0, solveAt: { 3: 4, 4: 3 },
    play: { samples: 200, budget: 80 }, bid: { samples: 300, budget: 100 },
  },
};
const DEFAULT_LEVEL = 'medium';

// Rough estimate of tricks a hand would take with a given trump.
function estimateTricks(hand, trump) {
  let total = 0;
  for (const s of SUITS) {
    const cards = hand.filter((c) => suitOf(c) === s).sort((a, b) => strength(b) - strength(a));
    if (!cards.length) continue;
    if (s === trump) {
      const value = { A: 1, K: 0.9, Q: 0.7, J: 0.5, 10: 0.35, 9: 0.3, 8: 0.25, 7: 0.2, 6: 0.2 };
      for (const c of cards) total += value[c.slice(0, -1)];
      total += Math.max(0, cards.length - 3) * 0.3;
    } else {
      // Count top cards in an unbroken run from the ace.
      let expect = RANKS.length - 1;
      for (const c of cards) {
        if (strength(c) !== expect) break;
        total += 1;
        expect--;
      }
      if (cards[0].startsWith('K') && cards.length >= 2) total += 0.4;
    }
  }
  return total;
}

function bestTrump(hand, options = TRUMPS) {
  let best = options[0];
  let bestVal = -1;
  for (const t of options) {
    const v = estimateTricks(hand, t);
    if (v > bestVal) { best = t; bestVal = v; }
  }
  return { trump: best, estimate: bestVal };
}

function easyBid(game, seat) {
  const { estimate } = bestTrump(game.hands[seat]);
  const canMake = Math.floor(estimate + 0.25);
  const options = game.validBids();
  if (options.length && options[0] <= canMake) return options[0];
  return 0;
}

function easyTrump(game, seat) {
  // Omi has no "no trumps", and the caller only sees their first 4 cards.
  const options = game.mode.teams ? SUITS : TRUMPS;
  return bestTrump(game.visibleHand(seat), options).trump;
}

const lowest = (cards, trump) =>
  [...cards].sort((a, b) => {
    const at = suitOf(a) === trump ? 1 : 0;
    const bt = suitOf(b) === trump ? 1 : 0;
    return at - bt || strength(a) - strength(b);
  })[0];

// True if no unplayed card of the same suit outranks this one.
function isBoss(game, card, seat) {
  const s = suitOf(card);
  const seen = new Set([...game.played, ...game.hands[seat]]);
  for (let i = strength(card) + 1; i < RANKS.length; i++) {
    if (!seen.has(RANKS[i] + s)) return false;
  }
  return true;
}

function easyPlay(game, seat, rng) {
  const legal = game.legalCards(seat);
  if (rng() < LEVELS.easy.careless) return legal[Math.floor(rng() * legal.length)];
  const trump = game.trump;
  const trick = game.currentTrick;

  if (trick.length === 0) {
    const boss = legal.filter((c) => suitOf(c) !== trump && isBoss(game, c, seat));
    if (boss.length) return boss[0];
    return lowest(legal, trump);
  }

  const ledSuit = suitOf(trick[0].card);
  const winnerSeat = trickWinner(trick, trump);
  const winningCard = trick.find((p) => p.seat === winnerSeat).card;
  const partnerWinning = game.isTeammate(seat, winnerSeat);
  const lastToPlay = trick.length === game.players - 1;

  if (partnerWinning && (lastToPlay || isBoss(game, winningCard, seat))) {
    return lowest(legal, trump);
  }
  const winners = legal
    .filter((c) => beats(c, winningCard, ledSuit, trump))
    .sort((a, b) => strength(a) - strength(b));
  if (winners.length) {
    // Prefer winning with a card of the led suit over trumping.
    return winners.find((c) => suitOf(c) === ledSuit) || winners[0];
  }
  return lowest(legal, trump);
}

const chooseBid = (game, seat, level = DEFAULT_LEVEL, rng = Math.random) =>
  (level === 'easy' ? easyBid(game, seat) : pickBid(game, seat, LEVELS[level], rng));
const chooseTrump = (game, seat, level = DEFAULT_LEVEL, rng = Math.random) =>
  (level === 'easy' ? easyTrump(game, seat) : pickTrump(game, seat, LEVELS[level], rng));
const choosePlay = (game, seat, level = DEFAULT_LEVEL, rng = Math.random) =>
  (level === 'easy' ? easyPlay(game, seat, rng) : pickCard(game, seat, LEVELS[level], rng));

module.exports = { LEVELS, DEFAULT_LEVEL, chooseBid, chooseTrump, choosePlay };
