import test from 'node:test';
import assert from 'node:assert/strict';
import { BOT_LEVELS, allMoves, checkTimeout, chooseBotMove, clockRemaining, makeMove, movesFor, newGame } from '../public/game.js';
import { createServer } from '../server.js';

function position(pieces, turn = 'white') {
  const game = newGame();
  game.board.fill(null);
  for (const [index, side, type] of pieces) game.board[index] = { side, type };
  game.turn = turn;
  game.positions = {};
  game.blocked = [14, 15];
  return game;
}

test('opening layout and blocked squares constrain movement', () => {
  const game = newGame(() => 0);
  assert.equal(game.board.length, 36);
  assert.deepEqual(movesFor(game, 6), []);
  assert.deepEqual(movesFor(game, 24), [18]);
  const rookGame = position([[12, 'white', 'r'], [35, 'black', 'p']]);
  assert.ok(movesFor(rookGame, 12).includes(13));
  assert.ok(!movesFor(rookGame, 12).includes(14));
  assert.ok(!movesFor(rookGame, 12).includes(16));
});

test('capturing transforms a piece and preserves its color', () => {
  const game = position([[24, 'white', 'r'], [18, 'black', 'n'], [5, 'black', 'r']]);
  const next = makeMove(game, 24, 18);
  assert.deepEqual(next.board[18], { side: 'white', type: 'n' });
  assert.equal(next.board[24], null);
  assert.equal(next.turn, 'black');
  assert.equal(game.board[24].type, 'r');
  assert.throws(() => makeMove(game, 24, 19), /Illegal move/);
});

test('pawn promotion, elimination and no-move victory are resolved', () => {
  const promotion = position([[6, 'white', 'p'], [35, 'black', 'r']]);
  assert.equal(makeMove(promotion, 6, 0).board[0].type, 'q');
  const elimination = position([[24, 'white', 'r'], [18, 'black', 'n']]);
  assert.equal(makeMove(elimination, 24, 18).winner, 'white');
  const trapped = position([[6, 'white', 'r'], [35, 'black', 'p']]);
  const result = makeMove(trapped, 6, 7);
  assert.equal(result.winner, 'white');
  assert.equal(result.reason, 'No legal moves');
});

test('threefold repetition results in a draw', () => {
  let game = position([[30, 'white', 'n'], [5, 'black', 'n']]);
  // The repeated position is counted after each return.
  const cycle = [[30, 19], [5, 16], [19, 30], [16, 5]];
  for (let n = 0; n < 3; n++) for (const [from, to] of cycle) {
    if (!game.winner) game = makeMove(game, from, to);
  }
  assert.equal(game.winner, 'draw');
  assert.equal(game.reason, 'Threefold repetition');
});

test('bot picks a legal move, preferring immediate victory', () => {
  const game = position([[24, 'white', 'r'], [18, 'black', 'n']]);
  for (const level of BOT_LEVELS) {
    const move = chooseBotMove(game, () => 0, level);
    assert.ok(allMoves(game).some(candidate => candidate.from === move.from && candidate.to === move.to));
    assert.deepEqual([move.from, move.to], [24, 18], level);
  }
});

test('stronger bot levels beat weaker ones', () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const [strong, weak] of [['medium', 'easy'], ['hard', 'easy'], ['hard', 'medium']]) {
    let game = newGame(random);
    while (!game.winner) {
      const move = chooseBotMove(game, random, game.turn === 'white' ? weak : strong, { timeMs: 100 });
      game = makeMove(game, move.from, move.to);
    }
    assert.equal(game.winner, 'black', `${strong} should beat ${weak}`);
  }
});

test('room lifecycle enforces player identity, turn order and legal moves', async t => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/`;
  async function post(path, body = {}) {
    const response = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  }
  const created = (await post('create', { minutes: 8 })).data;
  assert.equal(created.game.clock.minutes, 8);
  assert.equal((await post('create', { minutes: 99 })).data.game.clock.minutes, 5);
  assert.equal(created.side, 'white');
  assert.equal(created.ready, false);
  const joined = (await post('join', { code: created.code.toLowerCase() })).data;
  assert.deepEqual(joined.game, created.game);
  assert.equal(joined.side, 'black');
  assert.equal(joined.ready, true);
  assert.equal((await post('join', { code: created.code })).status, 409);
  assert.equal((await post('state', { code: created.code, token: 'wrong' })).status, 403);
  assert.equal((await post('move', { code: created.code, token: joined.token, from: 6, to: 12 })).status, 409);
  assert.equal((await post('move', { code: created.code, token: created.token, from: 24, to: 12 })).status, 400);
  const opening = allMoves(created.game)[0];
  const move = await post('move', { code: created.code, token: created.token, ...opening });
  assert.equal(move.status, 200);
  assert.equal((await post('state', { code: created.code, token: joined.token })).data.game.board[opening.to].side, 'white');
  await post('leave', { code: created.code, token: joined.token });
  assert.equal((await post('state', { code: created.code, token: created.token })).data.closed, true);
  assert.equal((await post('move', { code: created.code, token: joined.token, from: 6, to: 12 })).status, 409);
});

test('new matches vary while both sides have matching mirrored formations', () => {
  let seed = 731;
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const layouts = new Set();
  const obstacles = new Set();
  let separated = 0;
  const sets = new Set();
  for (let n = 0; n < 50; n++) {
    const game = newGame(random);
    for (let col = 0; col < 6; col++) {
      assert.equal(game.board[col].type, game.board[30 + col].type);
      assert.equal(game.board[6 + col].type, game.board[24 + col].type);
    }
    assert.equal(game.blocked.length, 2);
    assert.notEqual(game.blocked[0], game.blocked[1]);
    if (game.blocked[1] !== game.blocked[0] + 1 || Math.floor(game.blocked[0] / 6) !== Math.floor(game.blocked[1] / 6)) separated++;
    assert.ok(game.blocked.every(index => index >= 12 && index < 24 && !game.board[index]));
    assert.ok(allMoves(game, 'white').length > 0);
    assert.ok(allMoves(game, 'black').length > 0);
    layouts.add(game.board.slice(0, 6).map(piece => piece.type).join(''));
    sets.add(game.board.slice(0, 6).map(piece => piece.type).sort().join(''));
    obstacles.add(game.blocked.join(','));
  }
  assert.ok(layouts.size > 1);
  assert.ok(sets.size > 1);
  assert.ok(obstacles.size > 1);
  assert.ok(separated > 0);
});

test('engine supports smaller boards for tutorial lessons', () => {
  const board = Array(16).fill(null);
  board[6] = { side: 'white', type: 'p' };
  board[14] = { side: 'black', type: 'n' };
  const lesson = { board, blocked: [9], size: 4, turn: 'white', winner: null, halfMoves: 0, history: [], positions: {} };
  assert.deepEqual(movesFor(lesson, 6), [2]);
  const promoted = makeMove(lesson, 6, 2);
  assert.equal(promoted.board[2].type, 'q');
  assert.deepEqual(movesFor({ ...promoted, turn: 'white', winner: null }, 2).sort((a, b) => a - b), [0, 1, 3, 5, 6, 7, 8, 10, 14]);
});

test('chess clock starts after the first move, deducts thinking time and flags timeouts', () => {
  let game = newGame(() => 0, 3);
  assert.equal(clockRemaining(game, 'white', 10_000), 180_000);
  const [first] = allMoves(game);
  game = makeMove(game, first.from, first.to, 10_000);
  assert.equal(clockRemaining(game, 'white', 50_000), 180_000);
  assert.equal(clockRemaining(game, 'black', 50_000), 140_000);
  const [reply] = allMoves(game);
  game = makeMove(game, reply.from, reply.to, 50_000);
  assert.equal(game.clock.remaining.black, 140_000);
  assert.equal(checkTimeout(game, 60_000), game);
  assert.throws(() => makeMove(game, allMoves(game)[0].from, allMoves(game)[0].to, 50_000 + 180_000), /Out of time/);
  const flagged = checkTimeout(game, 50_000 + 180_000);
  assert.equal(flagged.winner, 'black');
  assert.equal(flagged.reason, 'Ran out of time');
  assert.equal(clockRemaining(flagged, 'white', 999_999), 0);
  assert.equal(newGame(() => 0, 7).clock, undefined);
});

test('server ends online matches when a player runs out of time', async t => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/`;
  const post = async (path, body = {}) => {
    const response = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  };
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const host = (await post('create', { minutes: 3 })).data;
  const guest = (await post('join', { code: host.code })).data;
  const opening = allMoves(host.game)[0];
  await post('move', { code: host.code, token: host.token, ...opening });
  t.mock.timers.tick(181_000);
  const state = (await post('state', { code: host.code, token: guest.token })).data;
  assert.equal(state.game.winner, 'white');
  assert.equal(state.game.reason, 'Ran out of time');
  const reply = allMoves({ ...state.game, winner: null })[0];
  assert.equal((await post('move', { code: host.code, token: guest.token, ...reply })).status, 409);
});

test('custom piece artwork and theme are served', async t => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const artwork = await fetch(`${base}/pieces.svg`);
  assert.equal(artwork.status, 200);
  assert.match(artwork.headers.get('content-type'), /^image\/svg\+xml/);
  const svg = await artwork.text();
  for (const piece of ['pawn', 'rook', 'bishop', 'knight', 'queen']) {
    assert.ok(svg.includes(`id="${piece}"`));
  }
  for (const [path, type] of [['/icon.svg', /^image\/svg\+xml/], ['/favicon.ico', /^image\/x-icon/]]) {
    const icon = await fetch(base + path);
    assert.equal(icon.status, 200, path);
    assert.match(icon.headers.get('content-type'), type);
  }
  const theme = await fetch(`${base}/theme.css`);
  assert.equal(theme.status, 200);
  assert.match(theme.headers.get('content-type'), /^text\/css/);
});
