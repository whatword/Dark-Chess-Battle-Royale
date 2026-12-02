'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const Game = require('./game');
const Bot = require('./bot');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};
const MAX_ROOMS = 200;
const BOT_DELAY = Number(process.env.BOT_DELAY ?? 800); // 機器人思考時間(毫秒)

const server = http.createServer((req, res) => {
  let p;
  try {
    p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404).end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache', // 改版後瀏覽器才會拿到新的 client.js
    });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server, maxPayload: 4096 });

let nextClientId = 1;
let nextRoomId = 1;
const clients = new Set(); // { ws, id, name, room }
const rooms = new Map(); // id -> { id, name, members:[client], seatOf:Map(client->seat), game }

const send = (c, msg) => {
  if (c.ws && c.ws.readyState === 1) c.ws.send(JSON.stringify(msg));
};
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);

function roomSummary(r) {
  return {
    id: r.id,
    name: r.name,
    players: r.members.length,
    bots: r.members.filter((m) => m.bot).length,
    max: Game.MAX_PLAYERS,
    playing: !!r.game && !r.game.over,
  };
}

function broadcastLobby() {
  const msg = { t: 'lobby', rooms: [...rooms.values()].map(roomSummary), online: clients.size };
  for (const c of clients) if (!c.room) send(c, msg);
}

function sendRoom(r) {
  const members = r.members.map((m) => ({ name: m.name, ready: m.ready, bot: !!m.bot }));
  for (const c of r.members) {
    if (c.bot) continue;
    const you = r.members.indexOf(c);
    const seat = r.game && r.seatOf.has(c) ? r.seatOf.get(c) : -1;
    send(c, {
      t: 'room',
      id: r.id,
      name: r.name,
      seat,
      you,
      min: Game.MIN_PLAYERS,
      max: Game.MAX_PLAYERS,
      members,
      playing: !!r.game && !r.game.over,
      game: r.game ? Game.view(r.game, seat) : null,
    });
  }
  scheduleBot(r);
}

function resetReady(r) {
  for (const m of r.members) m.ready = !!m.bot; // 機器人永遠準備好
}

// 輪到機器人時,稍後替它出手
function scheduleBot(r) {
  const g = r.game;
  if (!g || g.over || r.botTimer || rooms.get(r.id) !== r) return;
  const bot = r.members.find((m) => m.bot && r.seatOf.get(m) === g.turn);
  if (!bot) return;
  r.botTimer = setTimeout(() => {
    r.botTimer = null;
    if (rooms.get(r.id) !== r || r.game !== g || g.over || r.seatOf.get(bot) !== g.turn) return scheduleBot(r);
    const act = Bot.choose(g, g.turn);
    let err = '無可用動作';
    if (act && act.flip !== undefined) err = Game.flip(g, g.turn, act.flip);
    else if (act) err = Game.move(g, g.turn, act.move.from, act.move.to);
    if (err) console.error('bot error:', err);
    afterAction(r, err, bot);
  }, BOT_DELAY);
}

const isHuman = (m) => !m.bot;

function leaveRoom(c) {
  const r = c.room;
  if (!r) return;
  c.room = null;
  c.ready = false;
  r.members = r.members.filter((m) => m !== c);
  if (r.game && r.seatOf.has(c)) {
    Game.leave(r.game, r.seatOf.get(c)); // 對局中離開視同出局
    r.seatOf.delete(c);
  }
  if (!r.members.some(isHuman)) {
    clearTimeout(r.botTimer);
    rooms.delete(r.id);
  } else {
    if (!r.game || r.game.over) resetReady(r);
    sendRoom(r);
  }
  broadcastLobby();
}

function joinRoom(c, r) {
  if (r.members.length >= Game.MAX_PLAYERS) return send(c, { t: 'error', msg: '房間已滿' });
  if (r.game && !r.game.over) return send(c, { t: 'error', msg: '對局進行中' });
  r.members.push(c);
  c.room = r;
  resetReady(r);
  sendRoom(r);
  broadcastLobby();
}

function afterAction(r, err, c) {
  if (err) return send(c, { t: 'error', msg: err });
  if (r.game.over) resetReady(r);
  sendRoom(r);
  if (r.game.over) broadcastLobby();
}

function handle(c, m) {
  switch (m.t) {
    case 'hello':
      c.name = clean(m.name, 12) || `玩家${c.id}`;
      send(c, { t: 'welcome', id: c.id, name: c.name });
      broadcastLobby();
      return;
    case 'createRoom': {
      if (c.room) return;
      if (rooms.size >= MAX_ROOMS) return send(c, { t: 'error', msg: '房間數已達上限' });
      const id = String(nextRoomId++);
      const r = { id, name: `房間 ${id}`, members: [], seatOf: new Map(), game: null };
      rooms.set(id, r);
      return joinRoom(c, r);
    }
    case 'joinRoom': {
      if (c.room) return;
      const r = rooms.get(String(m.id));
      if (!r) return send(c, { t: 'error', msg: '房間不存在' });
      return joinRoom(c, r);
    }
    case 'leaveRoom':
      leaveRoom(c);
      send(c, { t: 'left' });
      broadcastLobby();
      return;
  }

  const r = c.room;
  if (!r) return;
  const seat = r.seatOf.get(c);
  switch (m.t) {
    case 'addBot': {
      if (r.game && !r.game.over) return;
      if (r.members.length >= Game.MAX_PLAYERS) return send(c, { t: 'error', msg: '房間已滿' });
      const n = r.members.filter((m) => m.bot).length + 1;
      r.members.push({ bot: true, name: `機器人${n}`, ready: true, room: r });
      resetReady(r);
      sendRoom(r);
      return broadcastLobby();
    }
    case 'removeBot': {
      if (r.game && !r.game.over) return;
      const i = r.members.map((x) => !!x.bot).lastIndexOf(true);
      if (i < 0) return;
      r.members.splice(i, 1);
      resetReady(r);
      sendRoom(r);
      return broadcastLobby();
    }
    case 'ready': {
      if (r.game && !r.game.over) return;
      c.ready = !!m.ready;
      if (r.members.length >= Game.MIN_PLAYERS && r.members.every((x) => x.ready)) {
        r.game = Game.createGame(r.members.map((x) => x.name));
        r.seatOf = new Map(r.members.map((x, i) => [x, i]));
        resetReady(r);
        sendRoom(r);
        broadcastLobby();
      } else sendRoom(r);
      return;
    }
    case 'flip':
      if (!r.game || seat === undefined) return;
      return afterAction(r, Game.flip(r.game, seat, m.idx), c);
    case 'move':
      if (!r.game || seat === undefined) return;
      return afterAction(r, Game.move(r.game, seat, m.from, m.to), c);
    case 'resign':
      if (!r.game || r.game.over || seat === undefined) return;
      Game.leave(r.game, seat);
      return afterAction(r, null, c);
  }
}

wss.on('connection', (ws) => {
  const c = { ws, id: nextClientId++, name: '', room: null, ready: false, last: 0, tokens: 20 };
  c.name = `玩家${c.id}`;
  clients.add(c);
  ws.isAlive = true;
  ws.on('pong', () => (ws.isAlive = true));
  ws.on('message', (data) => {
    // 簡單限速:每秒補 10 個,上限 20
    const now = Date.now();
    c.tokens = Math.min(20, c.tokens + ((now - c.last) / 1000) * 10);
    c.last = now;
    if (c.tokens < 1) return;
    c.tokens--;
    let m;
    try {
      m = JSON.parse(data);
    } catch {
      return;
    }
    if (!m || typeof m.t !== 'string') return;
    try {
      handle(c, m);
    } catch (e) {
      console.error(e);
    }
  });
  ws.on('close', () => {
    leaveRoom(c);
    clients.delete(c);
    broadcastLobby();
  });
  send(c, { t: 'welcome', id: c.id, name: c.name });
  broadcastLobby();
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);

if (require.main === module) {
  server.listen(PORT, () => console.log(`暗棋伺服器啟動: http://localhost:${PORT}`));
}

module.exports = { server };
