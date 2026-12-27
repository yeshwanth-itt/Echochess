export const SIZE = 6;
export const TIME_CONTROLS = [3, 5, 8];
export const names = { p: 'Pawn', n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen' };

const other = side => side === 'white' ? 'black' : 'white';
const inBounds = (r, c, n = SIZE) => r >= 0 && r < n && c >= 0 && c < n;

export function newGame(random = Math.random, minutes = null) {
  const board = Array(SIZE * SIZE).fill(null);
  const types = ['b', 'r', 'n'];
  const back = ['q', 'r', 'n', ...Array.from({ length: 3 }, () => types[Math.floor(random() * types.length)])];
  for (let i = back.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [back[i], back[j]] = [back[j], back[i]];
  }
  const middle = Array.from({ length: SIZE * 2 }, (_, i) => 2 * SIZE + i);
  const first = middle.splice(Math.floor(random() * middle.length), 1)[0];
  const second = middle[Math.floor(random() * middle.length)];
  for (let c = 0; c < SIZE; c++) {
    board[c] = { side: 'black', type: back[c] };
    board[SIZE + c] = { side: 'black', type: 'p' };
    board[4 * SIZE + c] = { side: 'white', type: 'p' };
    board[5 * SIZE + c] = { side: 'white', type: back[c] };
  }
  const game = { board, blocked: [first, second].sort((a, b) => a - b), turn: 'white', winner: null, reason: null, halfMoves: 0, history: [], lastMove: null, positions: {} };
  game.positions[positionKey(game)] = 1;
  if (TIME_CONTROLS.includes(minutes)) {
    const ms = minutes * 60000;
    // The clock starts after White's first move, so nobody loses time while a match is being set up.
    game.clock = { minutes, remaining: { white: ms, black: ms }, turnStart: null };
  }
  return game;
}

export function clockRemaining(game, side, now = Date.now()) {
  if (!game.clock) return null;
  const running = !game.winner && game.turn === side && game.clock.turnStart !== null;
  return Math.max(0, game.clock.remaining[side] - (running ? now - game.clock.turnStart : 0));
}

export function checkTimeout(game, now = Date.now()) {
  if (game.winner || !game.clock || clockRemaining(game, game.turn, now) > 0) return game;
  const next = structuredClone(game);
  next.clock.remaining[next.turn] = 0;
  next.clock.turnStart = null;
  next.winner = other(next.turn);
  next.reason = 'Ran out of time';
  return next;
}

function positionKey(game) {
  return `${game.turn}:${game.board.map(p => p ? `${p.side[0]}${p.type}` : '--').join('')}`;
}

export function movesFor(game, from) {
  const n = game.size || SIZE;
  if (!Number.isInteger(from) || from < 0 || from >= n * n || game.winner) return [];
  const piece = game.board[from];
  if (!piece) return [];
  const row = Math.floor(from / n), col = from % n;
  const moves = [];
  const add = (r, c, mode = 'either') => {
    if (!inBounds(r, c, n)) return false;
    const to = r * n + c;
    if (game.blocked.includes(to)) return false;
    const target = game.board[to];
    if (target?.side === piece.side) return false;
    if ((mode === 'empty' && target) || (mode === 'capture' && !target)) return false;
    moves.push(to);
    return !target;
  };
  if (piece.type === 'p') {
    const step = piece.side === 'white' ? -1 : 1;
    add(row + step, col, 'empty');
    add(row + step, col - 1, 'capture');
    add(row + step, col + 1, 'capture');
  } else if (piece.type === 'n') {
    for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) add(row + dr, col + dc);
  } else {
    const dirs = [];
    if (piece.type === 'r' || piece.type === 'q') dirs.push([-1,0],[1,0],[0,-1],[0,1]);
    if (piece.type === 'b' || piece.type === 'q') dirs.push([-1,-1],[-1,1],[1,-1],[1,1]);
    for (const [dr, dc] of dirs) {
      let r = row + dr, c = col + dc;
      while (inBounds(r, c, n) && add(r, c)) { r += dr; c += dc; }
    }
  }
  return moves;
}

export function allMoves(game, side = game.turn) {
  return game.board.flatMap((piece, from) => piece?.side === side ? movesFor(game, from).map(to => ({ from, to })) : []);
}

export function makeMove(game, from, to, now = Date.now()) {
  if (game.winner || !Number.isInteger(from) || !Number.isInteger(to) ||
      game.board[from]?.side !== game.turn || !movesFor(game, from).includes(to)) {
    throw new Error('Illegal move');
  }
  if (game.clock && clockRemaining(game, game.turn, now) <= 0) throw new Error('Out of time');
  const next = structuredClone(game);
  if (next.clock) {
    next.clock.remaining[next.turn] = clockRemaining(game, game.turn, now);
    next.clock.turnStart = now;
  }
  const piece = next.board[from], captured = next.board[to];
  next.board[from] = null;
  const type = captured ? captured.type : piece.type;
  const n = next.size || SIZE;
  const promoted = type === 'p' && (piece.side === 'white' ? to < n : to >= n * (n - 1));
  next.board[to] = { side: piece.side, type: promoted ? 'q' : type };
  next.lastMove = { from, to };
  next.halfMoves = captured || piece.type === 'p' ? 0 : next.halfMoves + 1;
  next.history.push({ side: piece.side, from, to, piece: piece.type, captured: captured?.type || null, result: next.board[to].type });
  next.turn = other(piece.side);
  if (!next.board.some(p => p?.side === next.turn)) {
    next.winner = piece.side;
    next.reason = 'All pieces captured';
  } else if (allMoves(next).length === 0) {
    next.winner = piece.side;
    next.reason = 'No legal moves';
  } else {
    const key = positionKey(next);
    next.positions[key] = (next.positions[key] || 0) + 1;
    if (next.positions[key] >= 3 || next.halfMoves >= 80) {
      next.winner = 'draw';
      next.reason = next.positions[key] >= 3 ? 'Threefold repetition' : '80 moves without a capture or pawn move';
    }
  }
  if (next.winner && next.clock) next.clock.turnStart = null;
  return next;
}


export const BOT_LEVELS = ['easy', 'medium', 'hard'];

const CODE = { p: 1, n: 2, b: 3, r: 4, q: 5 };
const VALUE = [0, 100, 300, 320, 500, 900];
const WIN = 1000000;
const MATE_BOUND = WIN - 1000;
const EXACT = 0, LOWER = 1, UPPER = 2;
const STOP = Symbol('stop');
const tableCache = new Map();

function tables(n) {
  if (tableCache.has(n)) return tableCache.get(n);
  let seed = 0x2545f491 + n;
  const rand = () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return seed >>> 0;
  };
  const sq = n * n, mid = (n - 1) / 2;
  const t = { knight: [], ortho: [], diag: [], center: [], zLo: new Int32Array(sq * 11), zHi: new Int32Array(sq * 11) };
  const rays = (r, c, dirs) => dirs.map(([dr, dc]) => {
    const ray = [];
    for (let a = r + dr, b = c + dc; inBounds(a, b, n); a += dr, b += dc) ray.push(a * n + b);
    return ray;
  }).filter(ray => ray.length);
  for (let i = 0; i < sq; i++) {
    const r = Math.floor(i / n), c = i % n;
    t.knight.push([[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]
      .filter(([dr, dc]) => inBounds(r + dr, c + dc, n)).map(([dr, dc]) => (r + dr) * n + c + dc));
    t.ortho.push(rays(r, c, [[-1,0],[1,0],[0,-1],[0,1]]));
    t.diag.push(rays(r, c, [[-1,-1],[-1,1],[1,-1],[1,1]]));
    t.center.push(Math.round((2 * mid - Math.abs(r - mid) - Math.abs(c - mid)) * 4));
  }
  for (let i = 0; i < sq * 11; i++) {
    t.zLo[i] = rand();
    t.zHi[i] = rand() & 0x1fffff;
  }
  t.turnLo = rand();
  t.turnHi = rand() & 0x1fffff;
  tableCache.set(n, t);
  return t;
}

// A compact make/unmake search engine; the public game objects are too costly to clone at every node.
class Engine {
  constructor(game, contempt = 0) {
    this.n = game.size || SIZE;
    this.sq = this.n * this.n;
    this.t = tables(this.n);
    this.board = new Int8Array(this.sq);
    this.blocked = new Uint8Array(this.sq);
    for (const i of game.blocked) this.blocked[i] = 1;
    this.counts = [0, 0];
    this.lo = 0;
    this.hi = 0;
    game.board.forEach((piece, i) => {
      if (!piece) return;
      const v = (piece.side === 'white' ? 1 : -1) * CODE[piece.type];
      this.board[i] = v;
      this.counts[v > 0 ? 0 : 1]++;
      this.xor(i, v);
    });
    this.side = game.turn === 'white' ? 1 : -1;
    if (this.side < 0) this.toggleTurn();
    this.rootSide = this.side;
    this.halfMoves = game.halfMoves || 0;
    this.contempt = contempt;
    this.seen = new Set(Object.keys(game.positions || {}).map(key => this.keyHash(key)));
    this.path = [];
    this.tt = new Map();
    this.killers = [];
    this.historyScore = new Int32Array(4096);
    this.nodes = 0;
    this.deadline = Infinity;
  }

  xor(i, v) {
    const idx = i * 11 + v + 5;
    this.lo ^= this.t.zLo[idx];
    this.hi ^= this.t.zHi[idx];
  }

  toggleTurn() {
    this.lo ^= this.t.turnLo;
    this.hi ^= this.t.turnHi;
  }

  key() {
    return (this.hi >>> 0) * 4294967296 + (this.lo >>> 0);
  }

  keyHash(key) {
    const [turn, cells] = key.split(':');
    let lo = turn === 'black' ? this.t.turnLo : 0, hi = turn === 'black' ? this.t.turnHi : 0;
    for (let i = 0; i < this.sq; i++) {
      const cell = cells.slice(i * 2, i * 2 + 2);
      if (cell === '--' || !CODE[cell[1]]) continue;
      const idx = i * 11 + (cell[0] === 'w' ? 1 : -1) * CODE[cell[1]] + 5;
      lo ^= this.t.zLo[idx];
      hi ^= this.t.zHi[idx];
    }
    return (hi >>> 0) * 4294967296 + (lo >>> 0);
  }

  tick() {
    if ((++this.nodes & 2047) === 0 && Date.now() > this.deadline) throw STOP;
  }

  generate(capturesOnly) {
    const { board: b, blocked, n, side, t } = this;
    const moves = [];
    for (let from = 0; from < this.sq; from++) {
      const type = b[from] * side;
      if (type <= 0) continue;
      if (type === 1) {
        const r = Math.floor(from / n) - side, c = from % n;
        if (r < 0 || r >= n) continue;
        const ahead = r * n + c;
        if (!capturesOnly && !blocked[ahead] && !b[ahead]) moves.push(from << 6 | ahead);
        for (const dc of [-1, 1]) {
          if (c + dc < 0 || c + dc >= n) continue;
          const to = ahead + dc;
          if (!blocked[to] && b[to] * side < 0) moves.push(from << 6 | to);
        }
      } else if (type === 2) {
        for (const to of t.knight[from]) {
          if (blocked[to]) continue;
          const v = b[to] * side;
          if (v < 0 || (v === 0 && !capturesOnly)) moves.push(from << 6 | to);
        }
      } else {
        const groups = type === 3 ? [t.diag[from]] : type === 4 ? [t.ortho[from]] : [t.ortho[from], t.diag[from]];
        for (const group of groups) for (const ray of group) for (const to of ray) {
          if (blocked[to]) break;
          const v = b[to] * side;
          if (v > 0) break;
          if (v < 0) { moves.push(from << 6 | to); break; }
          if (!capturesOnly) moves.push(from << 6 | to);
        }
      }
    }
    return moves;
  }

  make(m) {
    const from = m >> 6, to = m & 63, b = this.board;
    const moved = b[from], captured = b[to], side = this.side;
    let type = captured ? -captured * side : moved * side;
    if (type === 1 && Math.floor(to / this.n) === (side === 1 ? 0 : this.n - 1)) type = 5;
    const placed = type * side;
    this.xor(from, moved);
    if (captured) {
      this.xor(to, captured);
      this.counts[side === 1 ? 1 : 0]--;
    }
    this.xor(to, placed);
    b[from] = 0;
    b[to] = placed;
    const undo = [m, moved, captured, this.halfMoves];
    this.halfMoves = captured || moved * side === 1 ? 0 : this.halfMoves + 1;
    this.side = -side;
    this.toggleTurn();
    return undo;
  }

  unmake([m, moved, captured, halfMoves]) {
    const from = m >> 6, to = m & 63, b = this.board;
    this.toggleTurn();
    this.side = -this.side;
    this.xor(to, b[to]);
    if (captured) {
      this.xor(to, captured);
      this.counts[this.side === 1 ? 1 : 0]++;
    }
    this.xor(from, moved);
    b[to] = captured;
    b[from] = moved;
    this.halfMoves = halfMoves;
  }

  opponentEliminated() {
    return this.counts[this.side === 1 ? 0 : 1] === 0;
  }

  evaluate() {
    const { board: b, n, t } = this;
    let score = 0;
    for (let i = 0; i < this.sq; i++) {
      const v = b[i];
      if (!v) continue;
      const side = v > 0 ? 1 : -1, type = v * side;
      let value = VALUE[type];
      if (type === 1) {
        const advance = side === 1 ? n - 1 - Math.floor(i / n) : Math.floor(i / n);
        value += advance * advance * 6;
      } else value += type === 5 ? t.center[i] >> 1 : t.center[i];
      score += side * value;
    }
    return score * this.side;
  }

  order(moves, ttMove, ply) {
    const b = this.board, killers = this.killers[ply] || [];
    const score = m => {
      if (m === ttMove) return 1e9;
      const captured = b[m & 63];
      if (captured) return 1e8 + VALUE[Math.abs(captured)] * 16 - VALUE[Math.abs(b[m >> 6])];
      if (killers.includes(m)) return 9e7;
      return this.historyScore[m];
    };
    return moves.map(m => [score(m), m]).sort((a, b2) => b2[0] - a[0]).map(entry => entry[1]);
  }

  drawScore() {
    return this.side === this.rootSide ? -this.contempt : this.contempt;
  }

  quiesce(alpha, beta, ply) {
    this.tick();
    // Running out of moves loses, which matters most once few pieces remain.
    if (this.counts[this.side === 1 ? 0 : 1] <= 2 && !this.generate(false).length) return -WIN + ply;
    const stand = this.evaluate();
    if (stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    for (const m of this.order(this.generate(true), 0, ply)) {
      const undo = this.make(m);
      const score = this.opponentEliminated() ? WIN - ply - 1 : -this.quiesce(-beta, -alpha, ply + 1);
      this.unmake(undo);
      if (score >= beta) return score;
      if (score > alpha) alpha = score;
    }
    return alpha;
  }

  search(depth, alpha, beta, ply) {
    this.tick();
    const key = this.key();
    if (ply > 0 && (this.halfMoves >= 80 || this.seen.has(key) || this.path.includes(key))) return this.drawScore();
    const entry = this.tt.get(key);
    if (entry && ply > 0 && entry.depth >= depth) {
      const s = entry.score > MATE_BOUND ? entry.score - ply : entry.score < -MATE_BOUND ? entry.score + ply : entry.score;
      if (entry.flag === EXACT || (entry.flag === LOWER && s >= beta) || (entry.flag === UPPER && s <= alpha)) return s;
    }
    if (depth <= 0) return this.quiesce(alpha, beta, ply);
    const moves = this.generate(false);
    if (!moves.length) return -WIN + ply;
    const alphaStart = alpha;
    let best = -Infinity, bestMove = moves[0];
    this.path.push(key);
    for (const m of this.order(moves, entry?.move, ply)) {
      const undo = this.make(m);
      const score = this.opponentEliminated() ? WIN - ply - 1 : -this.search(depth - 1, -beta, -alpha, ply + 1);
      this.unmake(undo);
      if (score > best) { best = score; bestMove = m; }
      if (score > alpha) alpha = score;
      if (alpha >= beta) {
        if (!this.board[m & 63]) {
          const killers = this.killers[ply] || (this.killers[ply] = []);
          if (killers[0] !== m) { killers[1] = killers[0]; killers[0] = m; }
          this.historyScore[m] += depth * depth;
        }
        break;
      }
    }
    this.path.pop();
    if (this.tt.size > 400000) this.tt.clear();
    const stored = best > MATE_BOUND ? best + ply : best < -MATE_BOUND ? best - ply : best;
    this.tt.set(key, { depth, score: stored, flag: best <= alphaStart ? UPPER : best >= beta ? LOWER : EXACT, move: bestMove });
    return best;
  }

  // Exact score for every root move (used by the weaker levels, which then add noise).
  scoreMoves(depth) {
    const results = [];
    this.path.push(this.key());
    for (const m of this.generate(false)) {
      const undo = this.make(m);
      const score = this.opponentEliminated() ? WIN : -this.search(depth - 1, -Infinity, Infinity, 1);
      this.unmake(undo);
      results.push({ m, score });
    }
    this.path.pop();
    return results;
  }

  bestMove(timeMs, maxDepth = 64) {
    const moves = this.generate(false);
    if (moves.length <= 1) return moves[0] ?? null;
    const start = Date.now();
    this.deadline = start + timeMs;
    let best = this.order(moves, 0, 0)[0];
    const rootKey = this.key();
    for (let depth = 1; depth <= maxDepth; depth++) {
      const ordered = this.order(moves, best, 0);
      let alpha = -Infinity, iterationBest = null;
      try {
        this.path = [rootKey];
        for (const m of ordered) {
          const undo = this.make(m);
          const score = this.opponentEliminated() ? WIN - 1 : -this.search(depth - 1, -Infinity, -alpha, 1);
          this.unmake(undo);
          if (score > alpha) { alpha = score; iterationBest = m; }
        }
      } catch (error) {
        if (error !== STOP) throw error;
        // The previous best is searched first, so anything that beat it in the partial pass is an improvement.
        if (iterationBest !== null && iterationBest !== best && ordered.indexOf(iterationBest) > 0) best = iterationBest;
        break;
      }
      best = iterationBest;
      if (Math.abs(alpha) > MATE_BOUND || Date.now() - start > timeMs / 2) break;
    }
    return best;
  }
}

const toMove = m => ({ from: m >> 6, to: m & 63 });
const pick = (list, random) => list[Math.min(list.length - 1, Math.floor(random() * list.length))];

export function chooseBotMove(game, random = Math.random, level = 'medium', options = {}) {
  if (game.winner || !allMoves(game).length) return null;
  if (level === 'easy') {
    const scored = new Engine(game).scoreMoves(1);
    const wins = scored.filter(entry => entry.score > MATE_BOUND);
    if (wins.length && random() < 0.5) return toMove(pick(wins, random).m);
    if (random() < 0.25) {
      const best = Math.max(...scored.map(entry => entry.score));
      return toMove(pick(scored.filter(entry => entry.score === best), random).m);
    }
    return toMove(pick(scored, random).m);
  }
  if (level === 'hard') {
    let timeMs = options.timeMs ?? 1500;
    const remaining = clockRemaining(game, game.turn);
    if (remaining !== null) timeMs = Math.max(100, Math.min(timeMs, remaining / 25));
    return toMove(new Engine(game, 25).bestMove(timeMs, options.depth));
  }
  const scored = new Engine(game).scoreMoves(2).sort((a, b) => b.score - a.score);
  const best = scored[0].score;
  if (best > MATE_BOUND) return toMove(pick(scored.filter(entry => entry.score === best), random).m);
  // Medium plays sensibly but sometimes settles for a slightly worse move.
  const margin = random() < 0.2 ? 150 : 40;
  const safe = scored.filter(entry => entry.score >= best - margin && entry.score > -MATE_BOUND);
  return toMove(pick(safe.length ? safe : scored, random).m);
}
