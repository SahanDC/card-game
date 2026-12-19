// Simple heuristic bot.
const { SUITS, RANKS, TRUMPS, suitOf, strength, beats, trickWinner } = require('./game');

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

function chooseBid(game, seat) {
  const { estimate } = bestTrump(game.hands[seat]);
  const canMake = Math.floor(estimate + 0.25);
  const options = game.validBids();
  if (options.length && options[0] <= canMake) return options[0];
  return 0;
}

function chooseTrump(game, seat) {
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

function choosePlay(game, seat) {
  const legal = game.legalCards(seat);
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

module.exports = { chooseBid, chooseTrump, choosePlay, estimateTricks };
