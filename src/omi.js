// Omi: 4 players in two teams (seats 0 & 2 vs 1 & 3), 32 cards, no bidding.
// The first-card player sees their first 4 cards, calls trumps, then the rest are dealt.
const { SUITS, makeDeck, shuffle, suitOf, trickWinner } = require('./game');

const OMI = {
  id: 'omi', name: 'Omi', players: 4, teams: true,
  ranks: ['7', '8', '9', '10', 'J', 'Q', 'K', 'A'], handSize: 8, packets: [4, 4],
};
const WIN_TRICKS = 5; // a team needs 5 of the 8 tricks

class OmiGame {
  constructor({ target = 10, rng = Math.random, firstSeat = 0 } = {}) {
    this.mode = OMI;
    this.players = 4;
    this.target = target;
    this.rng = rng;
    this.teamScores = [0, 0]; // team 0 = seats 0 & 2, team 1 = seats 1 & 3
    this.bonus = 0; // extra points carried over from drawn hands
    this.firstSeat = firstSeat;
    this.round = 0;
    this.phase = 'waiting';
    this.winner = null;
    this.winnerTeam = null;
    this.log = [];
  }

  static teamOf(seat) { return seat % 2; }

  isTeammate(a, b) { return a !== b && a % 2 === b % 2; }

  scoreOf(seat) { return this.teamScores[seat % 2]; }

  addLog(msg) {
    this.log.push(msg);
    if (this.log.length > 50) this.log.shift();
  }

  startRound() {
    if (this.phase === 'gameOver') throw new Error('Game is over');
    this.round++;
    const deck = shuffle(makeDeck(OMI.ranks), this.rng);
    this.hands = [[], [], [], []];
    let next = 0;
    for (const packet of OMI.packets) {
      for (let p = 0; p < 4; p++) {
        const seat = (this.firstSeat + p) % 4;
        for (let k = 0; k < packet; k++) this.hands[seat].push(deck[next++]);
      }
    }
    this.dealOrder = this.hands.map((h) => [...h]);
    this.history = [];
    this.phase = 'trump'; // only the first 4 cards are visible until trumps are called
    this.declarer = this.firstSeat; // the trump caller
    this.trump = null;
    this.tricks = [0, 0, 0, 0];
    this.currentTrick = [];
    this.lastTrick = null;
    this.played = [];
    this.roundResult = null;
    this.turn = this.firstSeat;
    this.addLog(`Round ${this.round}: {p${this.firstSeat}} gets the first card and calls trumps.`
      + (this.bonus ? ` Bonus +${this.bonus} from the draw.` : ''));
  }

  // Cards a player can see right now (first packet only while trumps are being called).
  visibleHand(seat) {
    if (this.phase === 'trump') return this.dealOrder[seat].slice(0, OMI.packets[0]);
    return [...this.hands[seat]];
  }

  chooseTrump(seat, suit) {
    if (this.phase !== 'trump') throw new Error('Not choosing trump');
    if (seat !== this.declarer) throw new Error('Only the first player calls trumps');
    if (!SUITS.includes(suit)) throw new Error('Invalid trump');
    this.trump = suit;
    this.addLog(`{p${seat}} called {t${suit}}.`);
    this.phase = 'playing';
    this.turn = this.firstSeat;
  }

  legalCards(seat) {
    if (this.phase !== 'playing' || seat !== this.turn) return [];
    const hand = this.hands[seat];
    if (this.currentTrick.length === 0) return [...hand];
    const led = suitOf(this.currentTrick[0].card);
    const follow = hand.filter((c) => suitOf(c) === led);
    return follow.length ? follow : [...hand];
  }

  teamTricks() {
    return [this.tricks[0] + this.tricks[2], this.tricks[1] + this.tricks[3]];
  }

  play(seat, card) {
    if (this.phase !== 'playing') throw new Error('Not in playing phase');
    if (seat !== this.turn) throw new Error('Not your turn');
    if (!this.legalCards(seat).includes(card)) throw new Error('Illegal card');
    this.hands[seat] = this.hands[seat].filter((c) => c !== card);
    this.currentTrick.push({ seat, card });
    this.played.push(card);

    if (this.currentTrick.length < 4) {
      this.turn = (seat + 1) % 4;
      return;
    }

    const winner = trickWinner(this.currentTrick, this.trump);
    this.tricks[winner]++;
    this.lastTrick = { cards: this.currentTrick, winner };
    this.history.push(this.lastTrick);
    this.currentTrick = [];
    this.turn = winner;

    // Stop once the result can no longer change: someone has 5 and the
    // other team has at least 1 (so no sweep), or all 8 tricks are played.
    const [a, b] = this.teamTricks();
    const decided = (a >= WIN_TRICKS && b >= 1) || (b >= WIN_TRICKS && a >= 1) || a + b === OMI.handSize;
    if (decided) this.endRound();
  }

  endRound() {
    const tt = this.teamTricks();
    const callerTeam = this.declarer % 2;
    const carried = this.bonus;
    const result = { teamTricks: tt, callerTeam, bonus: carried };

    if (tt[0] === tt[1]) {
      this.bonus += 1;
      Object.assign(result, { kind: 'draw', team: null, points: 0, nextBonus: this.bonus });
      this.addLog(`Draw, 4 tricks each. The next hand is worth +${this.bonus} extra.`);
    } else {
      const team = tt[0] > tt[1] ? 0 : 1;
      let kind;
      let base;
      if (tt[team] === OMI.handSize) { kind = 'sweep'; base = 3; }
      else if (team === callerTeam) { kind = 'callerWon'; base = 1; }
      else { kind = 'callerLost'; base = 2; }
      const points = base + carried;
      this.teamScores[team] += points;
      this.bonus = 0;
      Object.assign(result, { kind, team, points });
      const what = kind === 'sweep' ? 'took all 8 tricks' : `won ${tt[team]} tricks`;
      this.addLog(`{p${team}} & {p${team + 2}} ${what} (+${points}${carried ? `, incl. +${carried} bonus` : ''}).`);
    }

    this.roundResult = result;
    const champ = [0, 1].find((t) => this.teamScores[t] >= this.target);
    if (champ !== undefined) {
      this.phase = 'gameOver';
      this.winnerTeam = champ;
      this.winner = champ; // seat of a player on the winning team
    } else {
      this.phase = 'roundEnd';
    }
  }

  nextRound() {
    if (this.phase !== 'roundEnd') throw new Error('Round not finished');
    this.firstSeat = (this.firstSeat + 1) % 4;
    this.startRound();
  }
}

module.exports = { OmiGame, OMI };
