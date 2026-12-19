// Every game mode the server offers, and a factory to start one.
const { Game, MODES: BID_MODES, DEFAULT_MODE, TARGET_MIN, TARGET_MAX } = require('./game');
const { OmiGame, OMI } = require('./omi');

const MODES = { ...BID_MODES, omi: OMI };

function createGame(mode, opts) {
  return mode === 'omi' ? new OmiGame(opts) : new Game({ ...opts, mode });
}

module.exports = { MODES, DEFAULT_MODE, TARGET_MIN, TARGET_MAX, createGame };
