const test = require('node:test');
const assert = require('node:assert');
const { once } = require('node:events');

process.env.PORT = '0';
process.env.BOT_DELAY = '1';
process.env.TRICK_PAUSE = '1';
process.env.DEAL_PAUSE = '1';
const { server, io } = require('../server');
const { io: connect } = require('socket.io-client');

// One human client + two bots play a whole game. Returns the final state.
async function playGame(url, { mode, target, playerId, level }) {
  const client = connect(url, { transports: ['websocket'] });
  const errors = [];
  client.on('errorMsg', (m) => errors.push(m));

  const done = new Promise((resolve) => {
    let started = false;
    client.on('state', (s) => {
      if (s.phase === 'lobby') {
        if (!started && s.seats.filter(Boolean).length === 1) {
          started = true;
          for (let i = 1; i < s.seats.length; i++) client.emit('addBot');
          client.emit('start');
        }
        return;
      }
      // Alone against bots, you get the first card of the game.
      if (s.round === 1) assert.equal(s.firstSeat, s.mySeat);
      if (s.phase === 'gameOver') return resolve(s);
      if (s.phase === 'roundEnd') return client.emit('nextRound');
      if (s.turn !== s.mySeat) return;
      // Hidden info check: we never see other hands.
      assert.equal(s.hand.length, s.cardCounts[s.mySeat]);
      // Always pass so the bots decide bids (and abandoned rounds get exercised).
      if (s.phase === 'bidding') client.emit('bid', 0);
      else if (s.phase === 'trump') client.emit('trump', s.mode.teams ? 'S' : 'NT');
      else if (s.phase === 'playing') client.emit('play', s.legal[0]);
    });
  });

  client.emit('create', { name: 'Tester', playerId, mode, target, level });
  const final = await done;
  client.close();
  return { final, errors };
}

test('full games over sockets in both modes', { timeout: 60000 }, async (t) => {
  t.after(() => { io.close(); server.close(); }); // also when a test fails
  if (!server.listening) await once(server, 'listening');
  const url = `http://localhost:${server.address().port}`;

  await t.test('Five of Eight to 10', async () => {
    const { final, errors } = await playGame(url, { mode: '5of8', target: 10, playerId: 'p1', level: 'hard' });
    assert.equal(final.level, 'hard');
    assert.equal(final.mode.id, '5of8');
    assert.equal(final.target, 10);
    assert.ok(final.seats[final.winner].score >= 10);
    assert.deepEqual(errors, []);
  });

  await t.test('Seven of Twelve to 7', async () => {
    const { final, errors } = await playGame(url, { mode: '7of12', target: 7, playerId: 'p2', level: 'nonsense' });
    assert.equal(final.level, 'medium', 'unknown levels fall back to Medium');
    assert.equal(final.mode.id, '7of12');
    assert.equal(final.mode.handSize, 12);
    assert.equal(final.target, 7);
    assert.ok(final.seats[final.winner].score >= 7);
    assert.deepEqual(errors, []);
  });

  await t.test('Omi (4 players, teams) to 10', async () => {
    const { final, errors } = await playGame(url, { mode: 'omi', target: 10, playerId: 'p3', level: 'easy' });
    assert.equal(final.level, 'easy');
    assert.equal(final.mode.id, 'omi');
    assert.equal(final.seats.length, 4);
    assert.ok(final.teamScores[final.winnerTeam] >= 10);
    // Teammates (opposite seats) show the same score.
    assert.equal(final.seats[0].score, final.seats[2].score);
    assert.deepEqual(errors, []);
  });

  await t.test('Omi hides the second 4 cards while trumps are called', async () => {
    const client = connect(url, { transports: ['websocket'] });
    const seen = await new Promise((resolve) => {
      let started = false;
      client.on('state', (s) => {
        if (s.phase === 'lobby' && !started) {
          started = true;
          for (let i = 1; i < s.seats.length; i++) client.emit('addBot');
          client.emit('start');
        } else if (s.phase === 'trump') resolve(s);
      });
      client.emit('create', { name: 'Peek', playerId: 'p4', mode: 'omi' });
    });
    client.close();
    assert.equal(seen.hand.length, 4);
    assert.equal(seen.dealOrder.length, 4);
    assert.ok(seen.cardCounts.every((c) => c === 4));
  });

  await t.test('a player who leaves mid-game is played by a bot; others carry on', async () => {
    const a = connect(url, { transports: ['websocket'] });
    const b = connect(url, { transports: ['websocket'] });
    const errors = [];
    b.on('errorMsg', (m) => errors.push(m));
    const code = await new Promise((resolve) => {
      a.once('state', (s) => resolve(s.code));
      a.emit('create', { name: 'Leaver', playerId: 'leaver', mode: '5of8', target: 5 });
    });
    const final = await new Promise((resolve) => {
      let started = false;
      let left = false;
      let acted = '';
      b.on('state', (s) => {
        if (s.phase === 'lobby') {
          if (!started && s.seats.filter(Boolean).length === 2) {
            started = true;
            b.emit('addBot');
            b.emit('start');
          }
          return;
        }
        if (!left) { left = true; a.emit('leave'); }
        if (s.phase === 'gameOver') return resolve(s);
        if (s.phase === 'roundEnd') return b.emit('nextRound');
        if (s.turn !== s.mySeat) return;
        // The leave re-sends the current state: act only once per turn.
        const turn = JSON.stringify([s.round, s.phase, s.bids, s.history.length, s.currentTrick]);
        if (turn === acted) return;
        acted = turn;
        if (s.phase === 'bidding') b.emit('bid', 0);
        else if (s.phase === 'trump') b.emit('trump', 'NT');
        else if (s.phase === 'playing') b.emit('play', s.legal[0]);
      });
      b.emit('join', { code, name: 'Stayer', playerId: 'stayer' });
    });
    assert.ok(final.seats[0].away, 'the leaver is shown as away');
    assert.deepEqual(errors, []);

    // The leaver can come back and gets their seat again.
    const back = await new Promise((resolve) => {
      a.once('state', resolve);
      a.emit('join', { code, name: 'Leaver', playerId: 'leaver' });
    });
    assert.equal(back.mySeat, 0);
    assert.equal(back.seats[0].away, false);
    a.close();
    b.close();
  });
});
