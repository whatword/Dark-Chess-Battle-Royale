import { createBoard3D } from './board3d.js';
const $ = (id) => document.getElementById(id);
const NAMES = {
  R: { K: '帥', A: '仕', E: '相', R: '俥', H: '傌', C: '炮', P: '兵' },
  B: { K: '將', A: '士', E: '象', R: '車', H: '馬', C: '包', P: '卒' },
};
NAMES.G = NAMES.B;
NAMES.U = NAMES.B;
const COLOR_NAME = { R: '紅', B: '黑', G: '綠', U: '藍' };

let ws;
let me = { name: '' };
let room = null;
let selected = null;
let b3d = null; // 3D 棋盤;瀏覽器不支援 WebGL 時維持 null,改用 DOM 棋盤
try {
  b3d = createBoard3D($('board3d'), { onCell: (i) => onCell(i) });
} catch (err) {
  console.warn('WebGL 不可用,改用平面棋盤', err);
}

function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
  ws.onopen = () => {
    const saved = localStorage.getItem('banqi-name');
    if (saved) send({ t: 'hello', name: saved });
  };
  ws.onmessage = (e) => onMessage(JSON.parse(e.data));
  ws.onclose = () => {
    toast('連線中斷,重新連線中…');
    showLobby();
    setTimeout(connect, 2000);
  };
}
const send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 2500);
}

function showLobby() {
  room = null;
  selected = null;
  if (b3d) b3d.clear();
  $('lobby').hidden = false;
  $('room').hidden = true;
}

function onMessage(m) {
  switch (m.t) {
    case 'welcome':
      me.name = m.name;
      $('whoami').textContent = `暱稱:${m.name}`;
      $('nameInput').value = m.name;
      break;
    case 'lobby':
      renderLobby(m);
      break;
    case 'room':
      renderRoom(m);
      break;
    case 'left':
      showLobby();
      break;
    case 'error':
      toast(m.msg);
      break;
  }
}

function renderLobby(m) {
  $('online').textContent = `線上 ${m.online} 人`;
  const ul = $('roomList');
  ul.textContent = '';
  if (!m.rooms.length) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = '目前沒有房間,建立一個吧';
    ul.appendChild(li);
  }
  for (const r of m.rooms) {
    const li = document.createElement('li');
    const info = document.createElement('span');
    info.textContent = `${r.name}(${r.players}/${r.max})${r.playing ? ' 對局中' : ''}`;
    const btn = document.createElement('button');
    btn.textContent = '加入';
    btn.disabled = r.players >= r.max || r.playing;
    btn.onclick = () => send({ t: 'joinRoom', id: r.id });
    li.append(info, btn);
    ul.appendChild(li);
  }
}

function renderRoom(m) {
  const wasActive = room && room.game && !room.game.over;
  room = m;
  if (m.game && !m.game.over && m.seat >= 0 && !wasActive) {
    const c = m.game.players[m.seat].color;
    toast(`遊戲開始!你是 ${COLOR_NAME[c]}方`);
  }
  selected = null;
  $('lobby').hidden = true;
  $('room').hidden = false;
  $('roomTitle').textContent = m.name;
  drawRoom();
}

function playerRow(name, color, extra, cls) {
  const row = document.createElement('div');
  row.className = 'pl ' + (cls || '');
  if (color) {
    const dot = document.createElement('span');
    dot.className = `dot ${color}`;
    row.appendChild(dot);
  }
  const n = document.createElement('span');
  n.className = 'grow';
  n.textContent = name;
  const t = document.createElement('span');
  t.className = 'tag' + (extra.ok ? ' ok' : '');
  t.textContent = extra.text;
  row.append(n, t);
  return row;
}

function drawRoom() {
  const m = room;
  const g = m.game;
  const seat = m.seat;
  const active = g && !g.over;
  const myTurn = active && seat >= 0 && g.turn === seat;

  // 玩家列表
  const box = $('players');
  box.textContent = '';
  if (active) {
    g.players.forEach((p, i) => {
      const text = `${COLOR_NAME[p.color]}方  剩 ${p.left} 顆  吃 ${p.kills}` + (p.out ? '  已出局' : '');
      const label = p.name + (i === seat ? '(你)' : '');
      box.appendChild(playerRow(label, p.color, { text }, (active && g.turn === i ? 'turn ' : '') + (p.out ? 'out' : '')));
    });
  } else {
    m.members.forEach((p, i) => {
      const label = p.name + (i === m.you ? '(你)' : '');
      box.appendChild(playerRow(label, null, { text: p.bot ? '機器人' : p.ready ? '已準備' : '未準備', ok: p.ready }, ''));
    });
  }

  // 狀態文字
  const status = $('status');
  if (!g || (g.over && seat < 0)) {
    status.textContent = m.members.length < m.min ? `等待更多玩家加入(${m.members.length}/${m.max},至少 ${m.min} 人)` : '全員按下「開始廝殺」後開始';
  } else if (g.over) {
    const names = g.result.winners.map((s) => g.players[s].name).join('、');
    const rank = g.result.ranking.map((r, i) => `${i + 1}. ${g.players[r.seat].name}  剩 ${r.left} 顆 吃 ${r.kills}`).join('\n');
    status.textContent = `遊戲結束:${g.reason}\n${g.result.winners.length > 1 ? '並列勝者' : '勝者'}:${names}\n${rank}`;
  } else if (seat >= 0 && g.players[seat].out) status.textContent = '你已出局,觀戰中';
  else if (myTurn) status.textContent = g.chain !== null ? '連吃中!請繼續吃子' : `輪到你(${COLOR_NAME[g.players[seat].color]}方)`;
  else status.textContent = `輪到 ${g.players[g.turn].name}`;

  // 棋盤
  const board = $('board');
  board.textContent = '';
  const showBoard = !(!g || (g.over && seat < 0));
  $('board3d').hidden = !(b3d && showBoard);
  if (!showBoard) {
    board.hidden = true;
    if (b3d) b3d.clear();
  } else {
    board.hidden = !!b3d;
    if (myTurn && g.chain !== null) selected = g.chain;
    const hints = new Set();
    if (myTurn && selected !== null) for (const mv of g.legal.moves) if (mv.from === selected) hints.add(mv.to);
    const movable = new Set(myTurn ? g.legal.moves.map((x) => x.from) : []);
    const flippable = new Set(myTurn ? g.legal.flips : []);
    if (b3d) {
      b3d.update({
        cols: g.cols,
        rows: g.rows,
        cells: g.board.map((p) => p && (p.up ? { up: true, side: p.side, kind: p.kind, label: NAMES[p.side][p.kind], energy: p.energy, max: p.max || Math.max(p.energy, 1) } : { up: false })),
        selected,
        hints,
        can: new Set([...flippable, ...movable, ...hints]),
      });
    } else g.board.forEach((p, i) => {
      const cell = document.createElement('div');
      cell.className = 'cell';
      if (i === selected) cell.classList.add('sel');
      if (hints.has(i)) cell.classList.add('hint', 'can', ...(p ? ['cap'] : []));
      if (flippable.has(i) || movable.has(i)) cell.classList.add('can');
      if (p) {
        const el = document.createElement('div');
        if (p.up) {
          el.className = `piece ${p.side}`;
          el.textContent = NAMES[p.side][p.kind];
          const bar = document.createElement('span');
          bar.className = 'energy';
          bar.title = `能量 ${p.energy}`;
          const fill = document.createElement('i');
          fill.style.width = `${Math.min(100, (p.energy / (p.max || Math.max(p.energy, 1))) * 100)}%`;
          const num = document.createElement('b');
          num.textContent = p.energy;
          bar.append(fill, num);
          cell.appendChild(bar);
        } else el.className = 'piece down';
        cell.appendChild(el);
      }
      cell.onclick = () => onCell(i);
      board.appendChild(cell);
    });
  }

  // 被吃掉的棋子
  const yard = $('graveyard');
  yard.textContent = '';
  yard.hidden = !g || (g.over && seat < 0);
  if (g) {
    const h = document.createElement('div');
    h.textContent = '被吃的棋子';
    yard.appendChild(h);
    for (const c of g.captures || []) {
      const row = document.createElement('div');
      row.className = 'gv';
      const pc = document.createElement('span');
      pc.className = `gp ${c.side}`;
      pc.textContent = NAMES[c.side][c.kind];
      const by = document.createElement('span');
      by.textContent = `← ${g.players[c.by].name}`;
      row.append(pc, by);
      yard.appendChild(row);
    }
  }
  // 按鈕
  const ready = $('readyBtn');
  ready.hidden = !!active;
  ready.disabled = m.members.length < m.min;
  ready.textContent = m.members[m.you].ready ? '取消開始' : '開始廝殺';
  $('addBotBtn').hidden = !!active;
  $('addBotBtn').disabled = m.members.length >= m.max;
  $('removeBotBtn').hidden = !!active || !m.members.some((x) => x.bot);
  $('endTurnBtn').hidden = !(myTurn && g.chain !== null);
}

function onCell(i) {
  const g = room && room.game;
  if (!g || g.over || room.seat < 0 || g.turn !== room.seat) return;
  if (selected !== null && g.legal.moves.some((x) => x.from === selected && x.to === i)) {
    const from = selected;
    selected = null;
    return send({ t: 'move', from, to: i });
  }
  if (g.legal.flips.includes(i)) return send({ t: 'flip', idx: i });
  if (g.chain !== null) return; // 連吃中不可改選其他棋子
  selected = g.legal.moves.some((x) => x.from === i) && i !== selected ? i : null;
  drawRoom();
}

$('nameBtn').onclick = () => {
  const name = $('nameInput').value.trim();
  if (!name) return;
  localStorage.setItem('banqi-name', name);
  send({ t: 'hello', name });
};
$('createBtn').onclick = () => {
  send({ t: 'createRoom' });
};
$('leaveBtn').onclick = () => send({ t: 'leaveRoom' });
$('readyBtn').onclick = () => send({ t: 'ready', ready: !room.members[room.you].ready });
$('addBotBtn').onclick = () => send({ t: 'addBot' });
$('removeBotBtn').onclick = () => send({ t: 'removeBot' });
$('endTurnBtn').onclick = () => send({ t: 'endTurn' });
connect();
