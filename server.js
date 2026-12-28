import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TIME_CONTROLS, checkTimeout, makeMove, newGame } from './public/game.js';

const publicDir = join(dirname(fileURLToPath(import.meta.url)), 'public');
const rooms = new Map();
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const token = () => randomBytes(24).toString('hex');
const roomCode = () => Array.from(randomBytes(6), n => alphabet[n % alphabet.length]).join('');
const json = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};
const snapshot = (room, side) => ({ code: room.code, side, ready: Boolean(room.players.black), game: room.game, closed: room.closed, serverNow: Date.now() });

async function body(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 4096) throw new Error('Request too large');
  }
  return text ? JSON.parse(text) : {};
}

export function createServer() {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) {
        if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });
        const data = await body(req);
        if (url.pathname === '/api/create') {
          let code;
          do { code = roomCode(); } while (rooms.has(code));
          const playerToken = token();
          const minutes = TIME_CONTROLS.includes(data.minutes) ? data.minutes : 5;
          const room = { code, players: { white: playerToken, black: null }, game: newGame(Math.random, minutes), closed: false, updated: Date.now() };
          rooms.set(code, room);
          return json(res, 200, { token: playerToken, ...snapshot(room, 'white') });
        }
        const code = typeof data.code === 'string' ? data.code.trim().toUpperCase() : '';
        const room = rooms.get(code);
        if (!room) return json(res, 404, { error: 'Room not found. Check the code and try again.' });
        if (url.pathname === '/api/join') {
          if (room.closed || room.players.black) return json(res, 409, { error: 'This room is no longer available.' });
          const playerToken = token();
          room.players.black = playerToken;
          room.updated = Date.now();
          return json(res, 200, { token: playerToken, ...snapshot(room, 'black') });
        }
        const side = Object.keys(room.players).find(key => room.players[key] && room.players[key] === data.token);
        if (!side) return json(res, 403, { error: 'You are not a player in this room.' });
        room.updated = Date.now();
        room.game = checkTimeout(room.game, room.updated);
        if (url.pathname === '/api/state') return json(res, 200, snapshot(room, side));
        if (url.pathname === '/api/leave') {
          room.closed = true;
          return json(res, 200, { ok: true });
        }
        if (url.pathname === '/api/move') {
          if (room.closed || !room.players.black) return json(res, 409, { error: 'The room is not active.' });
          if (room.game.winner) return json(res, 409, { error: 'The match is over.' });
          if (room.game.turn !== side) return json(res, 409, { error: 'It is not your turn.' });
          try { room.game = makeMove(room.game, data.from, data.to, room.updated); }
          catch { return json(res, 400, { error: 'Illegal move.' }); }
          return json(res, 200, snapshot(room, side));
        }
        return json(res, 404, { error: 'Unknown endpoint.' });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Method not allowed' });
      const files = { '/': 'index.html', '/index.html': 'index.html', '/style.css': 'style.css', '/theme.css': 'theme.css', '/app.js': 'app.js', '/game.js': 'game.js', '/bot-worker.js': 'bot-worker.js', '/menu-duels.js': 'menu-duels.js', '/sound.js': 'sound.js', '/pieces.svg': 'pieces.svg', '/icon.svg': 'icon.svg', '/favicon.ico': 'favicon.ico' };
      const file = files[url.pathname];
      if (!file) return json(res, 404, { error: 'Not found' });
      const content = await readFile(join(publicDir, file));
      const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
      res.writeHead(200, { 'Content-Type': types[extname(file)], 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : content);
    } catch (error) {
      if (error instanceof SyntaxError || error.message === 'Request too large') return json(res, 400, { error: 'Invalid request.' });
      console.error(error);
      if (!res.headersSent) json(res, 500, { error: 'Server error.' });
      else res.end();
    }
  });
}

const cleanup = setInterval(() => {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [code, room] of rooms) if (room.updated < cutoff) rooms.delete(code);
}, 10 * 60 * 1000);
cleanup.unref();

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT || 3000);
  createServer().listen(port, () => console.log(`Shapeshift Chess running at http://localhost:${port}`));
}
