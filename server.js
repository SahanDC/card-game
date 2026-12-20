const path = require('path');
const http = require('http');
const express = require('express');
const compression = require('compression');
const { Server } = require('socket.io');
const { sortHand } = require('./src/game');
const { MODES, DEFAULT_MODE, TARGET_MIN, TARGET_MAX, createGame } = require('./src/modes');
const bot = require('./src/bot');

const PORT = process.env.PORT || 3000;
const BOT_DELAY = Number(process.env.BOT_DELAY ?? 700);
const TRICK_PAUSE = Number(process.env.TRICK_PAUSE ?? 1300);
// Long enough for the deal animation and the hand to sort before bots start bidding.
const DEAL_PAUSE = Number(process.env.DEAL_PAUSE ?? 3000);
const BOT_NAMES = [
  '🐧 Sir Waddles', '🦥 Speedy Sloth', '🐸 Froggy Fingers', '🦆 Captain Quack',
  '🐐 Billy the Kid', '🦔 Prickly Pete', '🐼 Panda Pants', '🦒 Long Neck Larry',
  '🐙 Inky Eight-Arms', '🐒 Cheeky Monkey', '🦉 Professor Hoot', '🐊 Snappy Steve',
  '🐷 Hamlet', '🦘 Bouncy Bob', '🐌 Turbo', '🦩 Flamingo Joe',
];

const app = express();
app.use(compression());
// Card images never change, so let browsers cache them for a week.
app.use('/cards', express.static(path.join(__dirname, 'public', 'cards'), { maxAge: '7d' }));
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (_req, res) => res.send('ok'));
const server = http.createServer(app);
const io = new Server(server);

const rooms = new Map();

function newCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code;
  do {
    code = Array.from({ length: 4 }, () => letters[Math.floor(Math.random() * letters.length)]).join('');
  } while (rooms.has(code));
  return code;
}

const cleanMode = (m) => (MODES[m] ? m : DEFAULT_MODE);
const cleanLevel = (l) => (Object.hasOwn(bot.LEVELS, l) ? l : bot.DEFAULT_LEVEL);
const cleanTarget = (t) => {
  const n = Math.round(Number(t));
  return Number.isFinite(n) ? Math.min(TARGET_MAX, Math.max(TARGET_MIN, n)) : 10;
};

function createRoom({ mode, target, level } = {}) {
  const m = cleanMode(mode);
  const room = {
    code: newCode(),
    seats: Array(MODES[m].players).fill(null), // { id, name, isBot, socketId }
    mode: m,
    target: cleanTarget(target ?? 10),
    level: cleanLevel(level), // how well the bots play
    game: null,
    botTimer: null,
    lastActive: Date.now(),
  };
  rooms.set(room.code, room);
  return room;
}

function modeInfo(id) {
  const { name, handSize, minBid, packets, players, teams = false } = MODES[id];
  return { id, name, handSize, minBid, packets, players, teams };
}

// Cards dealt to a seat so far, in deal order (Omi hides the second packet until trumps are called).
function dealtSoFar(g, seat) {
  const n = g.visibleHand(seat).length + (g.dealOrder[seat].length - g.hands[seat].length);
  return g.dealOrder[seat].slice(0, n);
}

function viewFor(room, seat) {
  const g = room.game;
  const base = {
    code: room.code,
    mySeat: seat,
    seats: room.seats.map((p, i) => p && {
      name: p.name,
      isBot: p.isBot,
      connected: p.isBot || !!p.socketId,
      away: !!p.away,
      score: g ? g.scoreOf(i) : 0,
    }),
    phase: g ? g.phase : 'lobby',
    mode: modeInfo(g ? g.mode.id : room.mode),
    target: g ? g.target : room.target,
    nextMode: room.mode, // settings for the next game, editable in the lobby
    nextTarget: room.target,
    level: room.level,
  };
  if (!g || g.phase === 'waiting') return base;
  return {
    ...base,
    round: g.round,
    firstSeat: g.firstSeat,
    turn: g.turn,
    bids: g.bids,
    highBid: g.highBid,
    highBidder: g.highBidder,
    validBids: g.phase === 'bidding' && g.turn === seat ? g.validBids() : [],
    declarer: g.declarer,
    trump: g.trump,
    tricks: g.tricks,
    cardCounts: g.hands.map((_, i) => g.visibleHand(i).length),
    hand: seat !== null ? sortHand(g.visibleHand(seat)) : [],
    legal: seat !== null ? g.legalCards(seat) : [],
    currentTrick: g.currentTrick,
    lastTrick: g.lastTrick,
    history: g.history,
    dealOrder: seat !== null ? dealtSoFar(g, seat) : [],
    roundResult: g.roundResult,
    winner: g.winner,
    // Team games (Omi)
    teamScores: g.teamScores,
    bonus: g.bonus,
    winnerTeam: g.winnerTeam,
    log: g.log,
  };
}

function broadcast(room) {
  room.lastActive = Date.now();
  room.seats.forEach((p, i) => {
    if (p && !p.isBot && p.socketId) io.to(p.socketId).emit('state', viewFor(room, i));
  });
  scheduleBot(room);
}

function scheduleBot(room) {
  clearTimeout(room.botTimer);
  const g = room.game;
  if (!g || !['bidding', 'trump', 'playing'].includes(g.phase)) return;
  const p = room.seats[g.turn];
  if (!p || !(p.isBot || p.away)) return;
  // Nobody watching: pause instead of letting bots play on (the room then expires).
  const humanHere = room.seats.some((s) => s && !s.isBot && !s.away && s.socketId);
  if (!humanHere) return;
  const justFinishedTrick = g.phase === 'playing' && g.currentTrick.length === 0 && g.lastTrick;
  const omi = !!g.mode.teams;
  const justDealt = (g.phase === 'bidding' && g.bids.every((b) => b === null))
    || (omi && g.phase === 'trump') // first 4 cards just dealt
    || (omi && g.phase === 'playing' && !g.history.length && !g.currentTrick.length); // last 4 just dealt
  const delay = justDealt ? DEAL_PAUSE : justFinishedTrick ? TRICK_PAUSE : BOT_DELAY;
  room.botTimer = setTimeout(() => {
    const seat = g.turn;
    try {
      if (g.phase === 'bidding') g.bid(seat, bot.chooseBid(g, seat, room.level));
      else if (g.phase === 'trump') g.chooseTrump(seat, bot.chooseTrump(g, seat, room.level));
      else if (g.phase === 'playing') g.play(seat, bot.choosePlay(g, seat, room.level));
    } catch (e) {
      console.error('Bot error', e);
      return;
    }
    broadcast(room);
  }, delay);
}

function seatOf(room, playerId) {
  return room.seats.findIndex((p) => p && p.id === playerId);
}

io.on('connection', (socket) => {
  let room = null;
  let playerId = null;

  const fail = (msg) => socket.emit('errorMsg', msg);
  const mySeat = () => (room ? seatOf(room, playerId) : -1);

  function attach(r, id, name) {
    let seat = seatOf(r, id);
    if (seat === -1) {
      seat = r.seats.findIndex((p) => p === null);
      if (seat === -1) return fail('Room is full.');
      r.seats[seat] = { id, name, isBot: false, socketId: socket.id };
    } else {
      r.seats[seat].socketId = socket.id;
      r.seats[seat].away = false; // back from autopilot
      if (name) r.seats[seat].name = name;
    }
    room = r;
    playerId = id;
    socket.join(r.code);
    broadcast(r);
  }

  // Strip HTML-significant characters so names are always safe to display.
  const cleanName = (n) => String(n || '').replace(/[<>&"'`]/g, '').trim().slice(0, 16) || 'Player';

  socket.on('create', ({ name, playerId: id, mode, target, level }) => {
    if (!id) return fail('Missing player id.');
    attach(createRoom({ mode, target, level }), id, cleanName(name));
  });

  // Change game mode / target score / bot level; only between games.
  socket.on('setOptions', ({ mode, target, level } = {}) => {
    if (!room || mySeat() === -1) return;
    if (room.game && room.game.phase !== 'gameOver') return fail('Finish this game first.');
    if (mode !== undefined) {
      const m = cleanMode(mode);
      const n = MODES[m].players;
      if (n !== room.seats.length) {
        // Resize the table (3 <-> 4 seats): keep people first, then bots, drop the rest.
        const people = room.seats.filter((p) => p && !p.isBot);
        const bots = room.seats.filter((p) => p && p.isBot);
        if (people.length > n) return fail(`${MODES[m].name} is for ${n} players. Someone needs to leave first.`);
        const kept = [...people, ...bots].slice(0, n);
        room.seats = [...kept, ...Array(n - kept.length).fill(null)];
        clearTimeout(room.botTimer);
        room.game = null; // back to the lobby to fill seats
      }
      room.mode = m;
    }
    if (target !== undefined) room.target = cleanTarget(target);
    if (level !== undefined) room.level = cleanLevel(level);
    broadcast(room);
  });

  socket.on('join', ({ code, name, playerId: id }) => {
    const r = rooms.get(String(code || '').toUpperCase().trim());
    if (!r) return fail('Room not found.');
    if (!id) return fail('Missing player id.');
    attach(r, id, cleanName(name));
  });

  socket.on('addBot', () => {
    if (!room || room.game) return;
    const seat = room.seats.findIndex((p) => p === null);
    if (seat === -1) return;
    const used = room.seats.filter(Boolean).map((p) => p.name);
    const free = BOT_NAMES.filter((n) => !used.includes(n));
    const name = free[Math.floor(Math.random() * free.length)];
    room.seats[seat] = { id: `bot-${seat}-${Date.now()}`, name, isBot: true, socketId: null };
    broadcast(room);
  });

  socket.on('removeSeat', (seat) => {
    if (!room || room.game || mySeat() === -1) return;
    if (room.seats[seat] && room.seats[seat].isBot) {
      room.seats[seat] = null;
      broadcast(room);
    }
  });

  socket.on('start', () => {
    if (!room || mySeat() === -1) return;
    const n = room.seats.length;
    if (room.seats.some((p) => p === null)) return fail(`Need ${n} players (add bots to fill seats).`);
    if (room.game && room.game.phase !== 'gameOver') return;
    // Playing alone against bots: you always get the first card. Otherwise it's random.
    const humans = room.seats.map((p, i) => (p.isBot ? -1 : i)).filter((i) => i >= 0);
    const firstSeat = humans.length === 1 ? humans[0] : Math.floor(Math.random() * n);
    room.game = createGame(room.mode, { target: room.target, firstSeat });
    room.game.startRound();
    broadcast(room);
  });

  const act = (fn) => {
    const seat = mySeat();
    if (!room || !room.game || seat === -1) return;
    try {
      fn(room.game, seat);
      broadcast(room);
    } catch (e) {
      fail(e.message);
    }
  };

  socket.on('bid', (value) => act((g, s) => g.bid(s, Number(value))));
  socket.on('trump', (suit) => act((g, s) => g.chooseTrump(s, suit)));
  socket.on('play', (card) => act((g, s) => g.play(s, card)));
  socket.on('nextRound', () => act((g) => g.phase === 'roundEnd' && g.nextRound()));

  socket.on('leave', () => {
    if (!room) return;
    const seat = mySeat();
    if (seat !== -1 && !room.game) room.seats[seat] = null; // lobby: free the seat
    else if (seat !== -1) {
      // Mid-game: a bot plays this seat until the player rejoins with the room code.
      room.seats[seat].socketId = null;
      room.seats[seat].away = true;
    }
    socket.leave(room.code);
    broadcast(room);
    room = null;
  });

  socket.on('disconnect', () => {
    if (!room) return;
    const seat = mySeat();
    if (seat !== -1 && room.seats[seat].socketId === socket.id) {
      room.seats[seat].socketId = null;
      broadcast(room);
    }
  });
});

// Drop rooms idle for 2 hours.
setInterval(() => {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [code, r] of rooms) {
    if (r.lastActive < cutoff) {
      clearTimeout(r.botTimer);
      rooms.delete(code);
    }
  }
}, 10 * 60 * 1000).unref();

server.listen(PORT, () => console.log(`Card game running on http://localhost:${server.address().port}`));

module.exports = { server, io };
