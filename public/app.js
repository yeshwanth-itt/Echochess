import { BOT_LEVELS, SIZE, allMoves, checkTimeout, chooseBotMove, clockRemaining, makeMove, movesFor, names, newGame } from './game.js';
import { startMenuDuels } from './menu-duels.js';
import { isMuted, playSound, setMuted } from './sound.js';

// Online rooms need the Node server; keep this off for static hosts such as Poki and GitHub Pages.
const ONLINE_ENABLED = false;
const $ = id => document.getElementById(id);
const pieceIds = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen' };
let minutes = 5;
let clockOffset = 0;
let game = newGame(Math.random, minutes);
let mode = 'bot';
let choice = 'bot';
let screen = 'menu';
let playerSide = 'white';
let selected = null;
let session = null;
let botTimer = null;
let networkBusy = false;
let message = '';
let generation = 0;
let resultShown = false;
let heardMoves = 0;
let lastTick = null;
const GUIDED_DONE = 'shapeshift-chess-guided-done';
let guidedDone = (() => { try { return localStorage.getItem(GUIDED_DONE) === '1'; } catch { return false; } })();
let guided = false;
let coachNote = null;
let coachTimers = [];
let handTarget = null;
const storedLevel = (() => { try { return localStorage.getItem('botLevel'); } catch { return null; } })();
let botLevel = BOT_LEVELS.includes(storedLevel) ? storedLevel : 'medium';
let matchLevel = botLevel;
const levelHints = { easy: 'RELAXED', medium: 'GOOD COMPETITION', hard: 'NO MERCY' };
const levelNames = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
let botWorker;
let botRequest = 0;
try {
  botWorker = new Worker(new URL('./bot-worker.js', import.meta.url), { type: 'module' });
  // If the worker cannot load, fall back to thinking on the main thread.
  botWorker.onerror = () => {
    botWorker = null;
    scheduleBot();
  };
} catch {
  botWorker = null;
}

const squareName = index => `${'abcdef'[index % SIZE]}${SIZE - Math.floor(index / SIZE)}`;
const opponent = side => side === 'white' ? 'black' : 'white';
const capitalize = side => side[0].toUpperCase() + side.slice(1);
const activeHuman = () => mode === 'local' ? game.turn : playerSide;
const myTurn = () => !game.winner && game.turn === activeHuman() && (mode !== 'online' || Boolean(session?.ready && !session.closed));

async function api(endpoint, data = {}) {
  if (!ONLINE_ENABLED) throw new Error('Online play is not available in this version.');
  const response = await fetch(`/api/${endpoint}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'The server could not complete that request.');
  return result;
}

function disconnect() {
  resultShown = false;
  $('result-dialog').close();
  generation++;
  botRequest++;
  clearTimeout(botTimer);
  if (session) {
    const old = session;
    session = null;
    api('leave', { code: old.code, token: old.token }).catch(error => console.error('Could not leave room:', error));
  }
  networkBusy = false;
}

function startGame() {
  disconnect();
  mode = choice;
  if (mode === 'local') playerSide = 'white';
  resetCoach();
  // A player's very first bot match is a guided game against the Easy bot.
  guided = mode === 'bot' && !guidedDone;
  matchLevel = guided ? 'easy' : botLevel;
  // The guided game has no clock so new players can take their time.
  game = newGame(Math.random, guided ? null : minutes);
  selected = null;
  message = '';
  screen = 'game';
  render();
  playSound('start');
  scheduleBot();
}

function showMenu() {
  disconnect();
  resetCoach();
  guided = false;
  game = newGame(Math.random, minutes);
  selected = null;
  message = '';
  screen = 'menu';
  render();
}

function applySnapshot(snapshot, current) {
  if (session !== current) return;
  clockOffset = snapshot.serverNow - Date.now();
  const newer = snapshot.game.history.length > game.history.length || (snapshot.game.winner && !game.winner);
  const changed = (!current.ready && snapshot.ready) || (!current.closed && snapshot.closed) || newer;
  current.ready = current.ready || snapshot.ready;
  current.closed = current.closed || snapshot.closed;
  if (newer) {
    selected = null;
    game = snapshot.game;
  }
  if (current.closed) message = 'Your opponent left the room. Create or join another to play again.';
  if (changed) render();
}

async function poll(current) {
  while (session === current && !current.closed) {
    await new Promise(resolve => setTimeout(resolve, 1200));
    if (session !== current) return;
    try {
      const state = await api('state', { code: current.code, token: current.token });
      if (session !== current) return;
      if (message.startsWith('Connection interrupted')) {
        message = '';
        render();
      }
      applySnapshot(state, current);
    } catch (error) {
      if (session !== current) return;
      message = `Connection interrupted: ${error.message} Retrying…`;
      render();
    }
  }
}

async function connect(endpoint, code) {
  if (networkBusy) return;
  if (session) disconnect();
  const attempt = generation;
  networkBusy = true;
  message = endpoint === 'create' ? 'Creating your room…' : 'Joining your room…';
  render();
  try {
    const result = await api(endpoint, code ? { code } : { minutes });
    if (mode !== 'online' || attempt !== generation) {
      api('leave', { code: result.code, token: result.token }).catch(error => console.error('Could not leave room:', error));
      return;
    }
    session = { code: result.code, token: result.token, ready: result.ready, closed: false };
    playerSide = result.side;
    clockOffset = result.serverNow - Date.now();
    game = result.game;
    heardMoves = game.history.length;
    selected = null;
    message = '';
    poll(session);
  } catch (error) {
    if (attempt === generation) message = error.message;
  } finally {
    if (attempt === generation) {
      networkBusy = false;
      render();
    }
  }
}

// The bot always takes about this long per move so it feels like it is thinking.
const BOT_THINK_MS = 1000;

function scheduleBot() {
  clearTimeout(botTimer);
  if (mode !== 'bot' || game.winner || game.turn === playerSide) return;
  botTimer = setTimeout(() => {
    if (mode !== 'bot' || game.winner || game.turn === playerSide) return;
    game = checkTimeout(game);
    if (game.winner) return render();
    const id = ++botRequest;
    const position = game;
    const remaining = clockRemaining(position, position.turn);
    // Shorten the pause when the bot's clock is low so it never loses on time by waiting.
    const readyAt = Date.now() + (remaining === null ? BOT_THINK_MS : Math.min(BOT_THINK_MS, remaining / 25));
    if (guided) return applyBotMove(id, position, guidedBotMove(position), readyAt);
    if (botWorker) {
      botWorker.onmessage = ({ data }) => { if (data.id === id) applyBotMove(id, position, data.move, readyAt); };
      try {
        botWorker.postMessage({ id, level: matchLevel, game: position });
        return;
      } catch {
        botWorker = null;
      }
    }
    applyBotMove(id, position, chooseBotMove(position, Math.random, matchLevel), readyAt);
  }, 0);
}

function applyBotMove(id, position, move, readyAt = 0) {
  if (id !== botRequest || game !== position || mode !== 'bot') return;
  const wait = readyAt - Date.now();
  if (wait > 0) {
    botTimer = setTimeout(() => applyBotMove(id, position, move), wait);
    return;
  }
  game = checkTimeout(game);
  if (!game.winner && move) game = makeMove(game, move.from, move.to);
  render();
}

async function play(from, to) {
  if (mode !== 'online') {
    game = checkTimeout(game);
    if (game.winner) return render();
    game = makeMove(game, from, to);
    selected = null;
    render();
    scheduleBot();
    return;
  }
  if (!session || networkBusy) return;
  const current = session;
  networkBusy = true;
  message = '';
  selected = null;
  render();
  try {
    const state = await api('move', { code: current.code, token: current.token, from, to });
    applySnapshot(state, current);
  } catch (error) {
    if (session === current) message = error.message;
  } finally {
    if (session === current) {
      networkBusy = false;
      render();
    }
  }
}

function clickSquare(index) {
  if (!myTurn() || networkBusy) return;
  const piece = game.board[index];
  if (selected !== null && movesFor(game, selected).includes(index)) {
    play(selected, index);
  } else {
    selected = piece?.side === activeHuman() && index !== selected ? index : null;
    if (selected !== null) playSound('select');
    render();
  }
}

const squares = Array.from({ length: SIZE * SIZE }, (_, index) => {
  const square = document.createElement('button');
  square.type = 'button';
  square.setAttribute('role', 'gridcell');
  square.addEventListener('click', () => clickSquare(index));
  const symbol = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  symbol.setAttribute('class', 'piece');
  symbol.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  symbol.append(shape);
  const coordinate = document.createElement('span');
  coordinate.className = 'coord';
  coordinate.textContent = SIZE - Math.floor(index / SIZE);
  square.append(symbol, coordinate);
  return { square, symbol, shape, coordinate };
});
let boardSide = null;

const CONFETTI_COLORS = ['#df8377', '#f5c45b', '#a6ca82', '#eeeede', '#779957'];
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

// A short confetti burst from the centre of a square, celebrating a capture and transformation.
function confetti(target) {
  if (reduceMotion.matches || !target) return;
  const rect = target.getBoundingClientRect();
  const host = target.closest('dialog') || document.body;
  const layer = document.createElement('div');
  layer.className = 'confetti-layer';
  host.append(layer);
  const size = rect.width;
  const pieces = Array.from({ length: 22 }, (_, i) => {
    const bit = document.createElement('span');
    bit.className = 'confetti-bit';
    const w = 4 + Math.random() * 4;
    bit.style.cssText = `left:${rect.left + rect.width / 2}px;top:${rect.top + rect.height / 2}px;width:${w}px;height:${w * (Math.random() < 0.5 ? 1 : 1.8)}px;background:${CONFETTI_COLORS[i % CONFETTI_COLORS.length]};border-radius:${Math.random() < 0.3 ? '50%' : '1px'}`;
    layer.append(bit);
    // Mostly upward, then a gravity-style drop.
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.3;
    const reach = size * (0.55 + Math.random() * 0.75);
    const dx = Math.cos(angle) * reach, dy = Math.sin(angle) * reach;
    const spin = (Math.random() - 0.5) * 720;
    const duration = 1000 + Math.random() * 450, delay = Math.random() * 60;
    bit.animate([{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], { duration, delay, fill: 'both' });
    return bit.animate([
      { transform: 'translate(-50%, -50%) rotate(0deg) scale(.4)', easing: 'cubic-bezier(.2, .7, .4, 1)' },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) rotate(${spin * 0.5}deg) scale(1)`, offset: 0.35, easing: 'cubic-bezier(.45, 0, .8, .6)' },
      { transform: `translate(calc(-50% + ${dx * 1.3}px), calc(-50% + ${dy + size * 1.1}px)) rotate(${spin}deg) scale(.9)` }
    ], { duration, delay, fill: 'both' }).finished;
  });
  Promise.all(pieces).then(() => layer.remove());
}

// Guided first game: a coach bar and an animated hand walk new players through moving and capturing.
const lower = type => names[type].toLowerCase();

function resetCoach() {
  coachTimers.forEach(clearTimeout);
  coachTimers = [];
  coachNote = null;
}

function markGuidedDone() {
  guidedDone = true;
  try { localStorage.setItem(GUIDED_DONE, '1'); } catch {}
}

function endGuided() {
  resetCoach();
  guided = false;
  markGuidedDone();
}

function celebrateCapture(move) {
  resetCoach();
  coachNote = { text: `Shapeshift! Your ${lower(move.piece)} became a ${lower(move.result)}.`, celebrate: true };
  coachTimers.push(setTimeout(() => { coachNote = null; render(); }, 1800));
}

const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const isCapture = (position, move) => Boolean(position.board[move.to]);
const capturesFor = (position, side) => allMoves(position, side).filter(move => isCapture(position, move));

// In the guided game the bot never captures if it can avoid it, and it walks into the player's captures
// so the player wins quickly. It never leaves the player without a legal move.
function guidedBotMove(position) {
  const moves = allMoves(position);
  const quiet = moves.filter(move => !isCapture(position, move));
  let best = null, bestScore = -Infinity;
  for (const move of quiet.length ? quiet : moves) {
    const after = makeMove(position, move.from, move.to);
    if (after.winner === position.turn || !allMoves(after, playerSide).length) continue;
    const score = capturesFor(after, playerSide).length * 10 + Math.random();
    if (score > bestScore) { best = move; bestScore = score; }
  }
  return best || moves[0];
}

let hintCache = { key: null, move: null };

// The move the guide suggests: the first move is a centre pawn; then the best capture, or a sensible move.
function guidedHint() {
  const key = `${game.history.length}:${game.turn}`;
  if (hintCache.key === key) return hintCache.move;
  let move;
  const mine = allMoves(game, playerSide);
  const captures = mine.filter(m => isCapture(game, m));
  if (!game.history.some(m => m.side === playerSide) && !captures.length) {
    const centre = (SIZE - 1) / 2;
    move = mine.filter(m => game.board[m.from].type === 'p')
      .sort((a, b) => Math.abs(a.from % SIZE - centre) - Math.abs(b.from % SIZE - centre))[0];
  }
  if (!move && captures.length) {
    // Prefer captures that turn a piece into something at least as strong, then the most valuable target.
    const score = m => {
      const from = game.board[m.from].type, to = game.board[m.to].type;
      return (PIECE_VALUE[to] >= PIECE_VALUE[from] ? 100 : 0) + (from !== to ? 20 : 0) + PIECE_VALUE[to] * 2 - PIECE_VALUE[from];
    };
    move = captures.reduce((a, b) => score(b) > score(a) ? b : a);
  }
  if (!move) move = chooseBotMove(game, Math.random, 'medium') || mine[0];
  hintCache = { key, move };
  return move;
}

function coachStep() {
  if (!guided || screen !== 'game' || mode !== 'bot') return null;
  if (game.winner) {
    markGuidedDone();
    return null;
  }
  if (coachNote) return coachNote;
  if (!myTurn()) return { text: game.history.length ? 'Nice! Now watch the bot’s move…' : 'White moves first. Watch the bot’s move…' };
  const hint = guidedHint();
  if (!hint) return { text: 'Your turn!' };
  const piece = game.board[hint.from].type;
  const prey = game.board[hint.to]?.type;
  const first = !game.history.some(m => m.side === playerSide);
  const left = game.board.filter(p => p && p.side !== playerSide).length;
  if (selected === hint.from) {
    if (prey) {
      const text = piece === prey ? `Capture it! Same type, so your ${lower(piece)} stays a ${lower(prey)}.`
        : `Capture it! Your ${lower(piece)} becomes a ${lower(prey)}.`;
      return { text: left === 1 ? `${text} That’s the last piece!` : text, target: hint.to };
    }
    return { text: first ? 'Now tap the glowing square to move there.' : 'Move it here. The hand shows the best square.', target: hint.to };
  }
  if (selected !== null) return { text: 'Try this piece instead. Tap where the hand points.', target: hint.from };
  if (prey) return { text: `Your ${lower(piece)} can capture a ${lower(prey)}! Tap it.`, target: hint.from };
  if (first) return { text: 'Your turn! Tap the piece the hand points to.', target: hint.from };
  return { text: `${left} enemy pieces left. Tap your ${lower(piece)} to set up the next capture.`, target: hint.from };
}

function placeHand(index) {
  const hand = $('coach-hand');
  const rect = squares[index].square.getBoundingClientRect();
  const transform = `translate(${rect.left + rect.width / 2 + scrollX}px, ${rect.top + rect.height * 0.55 + scrollY}px)`;
  if (hand.hidden) {
    // Appear in place the first time, then glide between targets.
    hand.style.transition = 'none';
    hand.hidden = false;
    hand.style.transform = transform;
    void hand.offsetWidth;
    hand.style.transition = '';
  } else {
    hand.style.transform = transform;
  }
  handTarget = index;
}

function updateCoach() {
  const step = coachStep();
  $('coach').hidden = !step;
  $('status').hidden = Boolean(step);
  if (step) {
    $('coach-text').textContent = step.text;
    $('coach').classList.toggle('celebrate', Boolean(step.celebrate));
  }
  if (step?.target === undefined) {
    $('coach-hand').hidden = true;
    handTarget = null;
  } else {
    placeHand(step.target);
  }
}

addEventListener('resize', () => { if (handTarget !== null) placeHand(handTarget); });
$('coach-skip').addEventListener('click', () => { endGuided(); render(); });

const formatClock = ms => {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

function updateClocks() {
  const now = Date.now() + (mode === 'online' ? clockOffset : 0);
  for (const [id, side] of [['player-clock', playerSide], ['opponent-clock', opponent(playerSide)]]) {
    const clock = $(id);
    const remaining = clockRemaining(game, side, now);
    clock.hidden = remaining === null;
    if (remaining === null) continue;
    const running = !game.winner && game.turn === side && game.clock.turnStart !== null;
    const text = formatClock(remaining);
    if (clock.textContent !== text) clock.textContent = text;
    clock.classList.toggle('running', running);
    clock.classList.toggle('low', remaining < 30000);
    if (running && side === activeHuman()) {
      const second = Math.ceil(remaining / 1000);
      if (second <= 10 && second !== lastTick) playSound('tick');
      lastTick = second;
    }
  }
}

setInterval(() => {
  if (mode !== 'online' && !game.winner && game.clock) {
    const checked = checkTimeout(game);
    if (checked !== game) {
      game = checked;
      clearTimeout(botTimer);
      selected = null;
      render();
      return;
    }
  }
  updateClocks();
}, 200);

function render() {
  for (const button of document.querySelectorAll('.time[data-minutes]')) {
    button.classList.toggle('active', Number(button.dataset.minutes) === (session ? game.clock?.minutes : minutes));
    button.disabled = mode === 'online' && Boolean(session);
  }
  updateClocks();
  $('app-main').dataset.screen = screen;
  $('bot-mode').classList.toggle('active', choice === 'bot');
  $('local-mode').classList.toggle('active', choice === 'local');
  $('online-mode').classList.toggle('active', choice === 'online');
  $('bot-controls').hidden = choice !== 'bot';
  $('online-controls').hidden = choice !== 'online';
  $('new-game').hidden = choice === 'online';
  for (const button of document.querySelectorAll('.side')) button.classList.toggle('active', button.dataset.side === playerSide);
  for (const button of document.querySelectorAll('.level')) button.classList.toggle('active', button.dataset.level === botLevel);
  $('level-hint').textContent = levelHints[botLevel];
  $('create-room').disabled = networkBusy;
  $('join-form').querySelector('button').disabled = networkBusy;
  $('restart').hidden = mode === 'online';
  $('match-title').textContent = mode === 'bot' ? (guided ? 'Your first game · Guided' : `You vs. the bot · ${levelNames[matchLevel]}`) : mode === 'local' ? 'Pass & play' : session ? `Room ${session.code}` : 'A duel with a friend';
  $('opponent-name').textContent = mode === 'bot' ? `The bot · ${levelNames[matchLevel]}` : mode === 'local' ? 'Black' : 'Your opponent';
  $('player-name').textContent = mode === 'local' ? 'White' : 'You';
  for (const [id, side] of [['player-count', playerSide], ['opponent-count', opponent(playerSide)]]) {
    const badge = $(id);
    const left = game.board.filter(piece => piece?.side === side).length;
    const text = `${left}/${SIZE * 2}`;
    if (badge.textContent && badge.textContent !== text && left < Number(badge.textContent.split('/')[0])) {
      badge.classList.remove('bump');
      void badge.offsetWidth;
      badge.classList.add('bump');
    }
    badge.textContent = text;
    badge.className = badge.className.replace(/\b(white|black|low)\b/g, '').trim() + ` ${side}${left <= 3 ? ' low' : ''}`;
    badge.title = `${capitalize(side)} pieces left: ${left} of ${SIZE * 2}`;
    badge.setAttribute('aria-label', badge.title);
  }
  $('opponent-subtitle').textContent = mode === 'online' && !session?.ready ? 'WAITING FOR A PLAYER' : `${opponent(playerSide).toUpperCase()} PIECES`;
  $('player-subtitle').textContent = `${playerSide.toUpperCase()} PIECES`;
  const live = !game.winner && (mode !== 'online' || Boolean(session?.ready && !session.closed));
  $('player-indicator').classList.toggle('active', live && game.turn === playerSide);
  $('opponent-indicator').classList.toggle('active', live && game.turn !== playerSide);

  const legal = selected === null ? [] : movesFor(game, selected);
  if (boardSide !== playerSide) {
    const ordered = playerSide === 'white' ? squares : [...squares].reverse();
    $('board').replaceChildren(...ordered.map(({ square }) => square));
    boardSide = playerSide;
  }
  for (const [index, { square, symbol, shape, coordinate }] of squares.entries()) {
    const row = Math.floor(index / SIZE), col = index % SIZE;
    const piece = game.board[index];
    square.className = `square${(row + col) % 2 ? ' dark' : ''}${game.blocked.includes(index) ? ' blocked' : ''}${selected === index ? ' selected' : ''}${legal.includes(index) ? ' legal' : ''}${legal.includes(index) && piece ? ' capture' : ''}${game.lastMove && (game.lastMove.from === index || game.lastMove.to === index) ? ' last' : ''}`;
    square.setAttribute('aria-label', `${squareName(index)}, ${game.blocked.includes(index) ? 'blocked' : piece ? `${piece.side} ${names[piece.type]}` : 'empty'}${legal.includes(index) ? ', legal move' : ''}`);
    symbol.toggleAttribute('hidden', !piece);
    if (piece) {
      symbol.setAttribute('class', `piece ${piece.side}`);
      const href = `./pieces.svg#${pieceIds[piece.type]}`;
      if (shape.getAttribute('href') !== href) shape.setAttribute('href', href);
    }
    coordinate.hidden = col !== (playerSide === 'white' ? 0 : SIZE - 1);
  }
  let status;
  if (message) status = message;
  else if (mode === 'online' && !session) status = 'Create a room or enter a code to play online.';
  else if (mode === 'online' && !session.ready) status = `Room ${session.code} is ready. Share this code with a friend.`;
  else if (game.winner === 'draw') status = `It’s a draw · ${game.reason}`;
  else if (game.winner && mode === 'local') status = `${capitalize(game.winner)} wins! · ${game.reason}`;
  else if (game.winner) status = `${game.winner === playerSide ? 'You win!' : 'Your opponent wins.'} · ${game.reason}`;
  else if (mode === 'local') status = `${capitalize(game.turn)} to move · ${selected === null ? 'Select a piece to see its moves.' : 'Choose a highlighted square.'}`;
  else if (myTurn()) status = selected === null ? 'Your turn · Select a piece to see its moves.' : 'Choose a highlighted square.';
  else status = mode === 'bot' ? 'The bot is thinking…' : 'Waiting for your opponent’s move…';
  $('status').textContent = status;
  if (game.history.length < heardMoves) heardMoves = game.history.length;
  if (game.history.length > heardMoves) {
    heardMoves = game.history.length;
    const last = game.history[heardMoves - 1];
    playSound(last.captured ? 'capture' : last.result !== last.piece ? 'promote' : mode !== 'local' && last.side !== playerSide ? 'opponentMove' : 'move');
    if (last.captured) confetti(squares[last.to].square);
    if (guided && last.captured && last.result !== last.piece && last.side === playerSide && mode === 'bot') celebrateCapture(last);
  }
  if (game.winner && !resultShown) {
    resultShown = true;
    const outcome = game.winner === 'draw' ? 'draw' : mode === 'local' || game.winner === playerSide ? 'win' : 'lose';
    setTimeout(() => playSound(outcome), 280);
    const count = (predicate) => game.board.filter(predicate).length;
    const captures = side => game.history.filter(move => move.side === side && move.captured).length;
    $('result-reason').textContent = guided && game.winner === playerSide ? `${game.reason}. You know the rules now. Next game, pick your own difficulty!` : game.reason;
    $('result-moves').textContent = game.history.length;
    if (mode === 'local') {
      $('result-title').textContent = game.winner === 'draw' ? 'A well-fought draw.' : `${capitalize(game.winner)} wins!`;
      $('result-opponent').textContent = 'Pass & play';
      $('result-side-label').textContent = 'Players';
      $('result-side').textContent = 'White & Black';
      $('result-captures-label').textContent = 'Captures · white / black';
      $('result-captures').textContent = `${captures('white')} / ${captures('black')}`;
      $('result-remaining-label').textContent = 'Pieces left · white / black';
      $('result-remaining').textContent = `${count(piece => piece?.side === 'white')} / ${count(piece => piece?.side === 'black')}`;
    } else {
      $('result-title').textContent = guided && game.winner === playerSide ? 'You won your first game!' : game.winner === 'draw' ? 'A well-fought draw.' : game.winner === playerSide ? 'You win!' : 'You lost this duel.';
      $('result-opponent').textContent = guided ? 'The bot · Guided game' : mode === 'bot' ? `The bot · ${levelNames[matchLevel]}` : `Online · ${session.code}`;
      $('result-side-label').textContent = 'Your side';
      $('result-side').textContent = capitalize(playerSide);
      $('result-captures-label').textContent = 'Your captures';
      $('result-captures').textContent = captures(playerSide);
      $('result-remaining-label').textContent = 'Pieces left · you / opponent';
      $('result-remaining').textContent = `${count(piece => piece?.side === playerSide)} / ${count(piece => piece?.side === opponent(playerSide))}`;
    }
    $('rules-dialog').close();
    $('result-dialog').showModal();
  }
  $('move-count').textContent = String(game.history.length).padStart(2, '0');
  const log = $('move-log');
  log.replaceChildren();
  if (!game.history.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-log';
    empty.innerHTML = '<span>↗</span><p>The board is set.<br>Make your first move.</p>';
    log.append(empty);
  } else {
    for (const [index, move] of [...game.history.entries()].reverse()) {
      const row = document.createElement('div');
      row.className = 'move-row';
      const left = document.createElement('span');
      left.textContent = `${String(index + 1).padStart(2, '0')} · ${move.side === playerSide ? 'You' : mode === 'bot' ? 'Bot' : 'Opponent'}`;
      const right = document.createElement('strong');
      right.textContent = `${names[move.piece]} ${squareName(move.from)} → ${squareName(move.to)}${move.captured ? ` · becomes ${names[move.result]}` : move.result !== move.piece ? ' · promotes' : ''}`;
      row.append(left, right);
      log.append(row);
    }
  }
  updateCoach();
}

const chooseMode = next => {
  choice = next;
  render();
};
$('bot-mode').addEventListener('click', () => chooseMode('bot'));
$('local-mode').addEventListener('click', () => chooseMode('local'));
if (ONLINE_ENABLED) {
  $('online-mode').hidden = false;
  $('online-mode').addEventListener('click', () => chooseMode('online'));
}
document.querySelectorAll('.side').forEach(button => button.addEventListener('click', () => {
  playerSide = button.dataset.side;
  render();
}));
document.querySelectorAll('.level').forEach(button => button.addEventListener('click', () => {
  botLevel = button.dataset.level;
  try { localStorage.setItem('botLevel', botLevel); } catch {}
  render();
}));
document.querySelectorAll('.time[data-minutes]').forEach(button => button.addEventListener('click', () => {
  minutes = Number(button.dataset.minutes);
  render();
}));
$('new-game').addEventListener('click', startGame);
const renderSoundToggle = () => {
  const toggle = $('sound-toggle');
  toggle.classList.toggle('muted', isMuted());
  toggle.setAttribute('aria-pressed', String(isMuted()));
  toggle.title = toggle.ariaLabel = isMuted() ? 'Unmute sound' : 'Mute sound';
};
$('sound-toggle').addEventListener('click', () => {
  setMuted(!isMuted());
  renderSoundToggle();
});
renderSoundToggle();
// A soft click for interface buttons; board squares have their own move sounds.
document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (button && !button.disabled && !button.matches('.square, .mini-cell, #sound-toggle, #new-game, #restart, #result-play')) playSound('click');
});
startMenuDuels(document.querySelector('.game-layout'));
$('restart').addEventListener('click', startGame);
$('back-menu').addEventListener('click', showMenu);
if (ONLINE_ENABLED) {
  $('create-room').addEventListener('click', () => {
    mode = 'online';
    screen = 'game';
    connect('create');
  });
  $('join-form').addEventListener('submit', event => {
    event.preventDefault();
    mode = 'online';
    screen = 'game';
    connect('join', $('room-code').value.trim().toUpperCase());
  });
}
const SVG_NS = 'http://www.w3.org/2000/svg';
const LESSON_SIZE = 4;
const lessons = [
  {
    title: 'Goal', icon: 'p',
    text: 'Capture every black piece on the board.',
    note: 'You also win if your rival is left with no legal move.',
    pieces: { 5: ['white', 'r'], 13: ['black', 'r'], 15: ['black', 'r'] },
    solution: [[5, 13], [13, 15]]
  },
  {
    title: 'Transformation', icon: 'n',
    text: 'Your piece turns into the piece it captures.',
    pieces: { 14: ['white', 'p'], 9: ['black', 'n'], 2: ['black', 'r'], 0: ['black', 'q'] },
    solution: [[14, 9], [9, 2], [2, 0]]
  },
  {
    title: 'Barriers', icon: 'r',
    text: 'Striped cells block the way. Only a knight can jump past them.',
    pieces: { 13: ['white', 'n'], 6: ['black', 'b'], 11: ['black', 'r'], 3: ['black', 'n'] },
    blocked: [4, 5, 8, 9, 10, 14],
    solution: [[13, 6], [6, 11], [11, 3]]
  },
  {
    title: 'Promotion', icon: 'q',
    text: 'A pawn that reaches the far edge becomes a queen.',
    note: 'No kings, no check. Repeating a position three times is a draw.',
    pieces: { 6: ['white', 'p'], 14: ['black', 'n'] },
    solution: [[6, 2], [2, 14]]
  }
];
let lessonIndex = 0;
let lesson = null;
let lessonSelected = null;
let demoTimers = [];

function pieceIcon(side, type) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', `piece ${side}`);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `./pieces.svg#${pieceIds[type]}`);
  svg.append(use);
  return svg;
}

function lessonGame({ pieces, blocked = [] }) {
  const board = Array(LESSON_SIZE * LESSON_SIZE).fill(null);
  for (const [index, [side, type]] of Object.entries(pieces)) board[index] = { side, type };
  return { board, blocked, size: LESSON_SIZE, turn: 'white', winner: null, reason: null, halfMoves: 0, history: [], lastMove: null, positions: {} };
}

const lessonSolved = () => !lesson.board.some(piece => piece?.side === 'black');
const demoRunning = () => demoTimers.length > 0;

function stopDemo() {
  demoTimers.forEach(clearTimeout);
  demoTimers = [];
}

const lessonCells = Array.from({ length: LESSON_SIZE * LESSON_SIZE }, (_, index) => {
  const cell = document.createElement('button');
  cell.type = 'button';
  cell.setAttribute('role', 'gridcell');
  cell.addEventListener('click', () => clickLessonCell(index));
  return cell;
});
$('lesson-board').append(...lessonCells);

function animateLessonMove(from, to, captured) {
  const icon = lessonCells[to].querySelector('svg');
  if (!icon || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const size = lessonCells[0].getBoundingClientRect().width;
  const dx = (from % LESSON_SIZE - to % LESSON_SIZE) * size;
  const dy = (Math.floor(from / LESSON_SIZE) - Math.floor(to / LESSON_SIZE)) * size;
  lessonCells[to].classList.add('moving');
  const slide = icon.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.3,.7,.4,1)' });
  slide.onfinish = () => {
    lessonCells[to].classList.remove('moving');
    if (captured) icon.animate([{ transform: 'scale(.6)', opacity: .4 }, { transform: 'scale(1.15)', opacity: 1 }, { transform: 'scale(1)' }], { duration: 320, easing: 'ease-out' });
  };
}

function renderLesson(move) {
  const current = lessons[lessonIndex];
  const legal = lessonSelected === null ? [] : movesFor(lesson, lessonSelected);
  const solved = lessonSolved();
  const stuck = !solved && allMoves(lesson, 'white').length === 0;
  for (const [index, cell] of lessonCells.entries()) {
    const piece = lesson.board[index];
    const r = Math.floor(index / LESSON_SIZE), c = index % LESSON_SIZE;
    const blocked = lesson.blocked.includes(index);
    cell.className = `mini-cell${(r + c) % 2 ? ' dark' : ''}${blocked ? ' blocked' : ''}${index === lessonSelected ? ' selected' : ''}${legal.includes(index) ? (piece ? ' ring' : ' dot') : ''}`;
    cell.setAttribute('aria-label', `${'abcd'[c]}${LESSON_SIZE - r}, ${blocked ? 'blocked' : piece ? `${piece.side} ${names[piece.type]}` : 'empty'}${legal.includes(index) ? ', legal move' : ''}`);
    cell.disabled = solved || demoRunning();
    cell.replaceChildren(...(piece ? [pieceIcon(piece.side, piece.type)] : []));
  }
  if (move) animateLessonMove(move.from, move.to, move.captured);
  $('lesson-title').textContent = current.title;
  $('lesson-text').textContent = current.text;
  $('lesson-note').textContent = current.note || '';
  $('lesson-note').hidden = !current.note;
  $('lesson-status').textContent = solved ? 'Nicely done!' : stuck ? 'No moves left. Tap ↻ to try again.' : '';
  $('lesson-status').className = `lesson-status${solved ? ' success' : stuck ? ' warn' : ''}`;
  $('lesson-restart').disabled = demoRunning() || lesson.history.length === 0;
  const last = lessonIndex === lessons.length - 1;
  const action = $('lesson-action');
  action.textContent = solved ? (last ? 'Play' : 'Next') : 'Show me';
  action.classList.toggle('ready', solved);
  action.disabled = demoRunning();
  $('lesson-count').textContent = `${lessonIndex + 1}/${lessons.length}`;
  $('lesson-icons').querySelectorAll('svg').forEach((icon, i) => {
    icon.classList.toggle('done', i < lessonIndex || (i === lessonIndex && solved));
    icon.classList.toggle('current', i === lessonIndex);
  });
}

function startLesson(index) {
  stopDemo();
  lessonIndex = index;
  lesson = lessonGame(lessons[index]);
  lessonSelected = null;
  renderLesson();
}

function playLessonMove(from, to) {
  const captured = Boolean(lesson.board[to]);
  const next = makeMove(lesson, from, to);
  lesson = { ...next, turn: 'white', winner: null, reason: null, positions: {} };
  lessonSelected = null;
  const last = next.history[next.history.length - 1];
  playSound(captured ? 'capture' : last.result !== last.piece ? 'promote' : 'move');
  renderLesson({ from, to, captured });
  if (captured) confetti(lessonCells[to]);
  if (lessonSolved()) setTimeout(() => playSound('solved'), 300);
}

function clickLessonCell(index) {
  if (demoRunning() || lessonSolved()) return;
  if (lessonSelected !== null && movesFor(lesson, lessonSelected).includes(index)) {
    playLessonMove(lessonSelected, index);
    return;
  }
  lessonSelected = lesson.board[index]?.side === 'white' && index !== lessonSelected ? index : null;
  if (lessonSelected !== null) playSound('select');
  renderLesson();
}

function showLessonSolution() {
  startLesson(lessonIndex);
  let delay = 350;
  for (const [from, to] of lessons[lessonIndex].solution) {
    demoTimers.push(setTimeout(() => { lessonSelected = from; renderLesson(); }, delay));
    delay += 650;
    demoTimers.push(setTimeout(() => playLessonMove(from, to), delay));
    delay += 750;
  }
  demoTimers.push(setTimeout(() => { demoTimers = []; renderLesson(); }, delay));
  renderLesson();
}

function closeTutorial() {
  stopDemo();
  if ($('rules-dialog').open) $('rules-dialog').close();
}

function openTutorial() {
  $('result-dialog').close();
  startLesson(0);
  $('rules-dialog').showModal();
}

$('lesson-icons').append(...lessons.map(({ icon }) => pieceIcon('white', icon)));
$('lesson-action').addEventListener('click', () => {
  if (!lessonSolved()) showLessonSolution();
  else if (lessonIndex < lessons.length - 1) startLesson(lessonIndex + 1);
  else closeTutorial();
});
$('lesson-restart').addEventListener('click', () => startLesson(lessonIndex));
$('close-rules').addEventListener('click', closeTutorial);
$('rules-dialog').addEventListener('cancel', stopDemo);
$('rules-dialog').addEventListener('close', stopDemo);
for (const id of ['rules-button', 'rules-link']) $(id).addEventListener('click', openTutorial);
$('close-result').addEventListener('click', () => $('result-dialog').close());
$('result-play').addEventListener('click', startGame);
$('result-menu').addEventListener('click', showMenu);
window.addEventListener('pagehide', () => {
  if (ONLINE_ENABLED && session) navigator.sendBeacon('/api/leave', new Blob([JSON.stringify({ code: session.code, token: session.token })], { type: 'application/json' }));
});
render();
