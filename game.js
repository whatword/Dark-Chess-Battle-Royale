'use strict';
// 多人暗棋規則引擎。每位玩家一種顏色(各 16 顆),棋盤固定 8 行、(2 * 人數) 列。
// 棋盤 index = r * COLS + c。

const COLS = 8;
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 4;
const COLORS = ['R', 'B', 'G', 'U']; // 紅、黑、綠、藍
const DRAW_LIMIT = 50; // 連續 50 步無吃子、無翻棋 -> 結束並依剩餘棋數排名

// rank: 帥/將 7 > 仕/士 6 > 相/象 5 > 俥/車 4 > 傌/馬 3 > 炮/包 2 > 兵/卒 1
const KINDS = [
  { kind: 'K', rank: 7, count: 1 },
  { kind: 'A', rank: 6, count: 2 },
  { kind: 'E', rank: 5, count: 2 },
  { kind: 'R', rank: 4, count: 2 },
  { kind: 'H', rank: 3, count: 2 },
  { kind: 'C', rank: 2, count: 2 },
  { kind: 'P', rank: 1, count: 5 },
];
// 能量條:吃子消耗被吃者的能量值;每回合開始補滿(炮改為每回合 +1)
const ENERGY = { K: 10, A: 5, E: 4, R: 3, H: 2, C: 1, P: 1 };
const energyOf = (p) => (p.energy === undefined ? ENERGY[p.kind] : p.energy);
// 攻擊者吃掉 def 要扣多少能量
function captureCost(att, def) {
  if (att.kind === 'C') return 1; // 炮:吃一子 -1
  if (att.kind === 'P') return def.kind === 'K' ? energyOf(att) : def.kind === 'P' ? 0 : ENERGY[def.kind]; // 兵吃將歸零,兵吃兵免費
  return ENERGY[def.kind];
}
// 某位玩家回合開始:己方棋子補滿能量,炮 +1
function refill(g, seat) {
  const color = g.players[seat].color;
  for (const p of g.board) {
    if (!p || !p.up || p.side !== color) continue; // 未翻開的棋(含炮)不計能量
    p.energy = p.kind === 'C' ? energyOf(p) + 1 : ENERGY[p.kind];
  }
}
const RANK = Object.fromEntries(KINDS.map((k) => [k.kind, k.rank]));

function shuffle(arr, rnd = Math.random) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function createGame(names, rnd = Math.random) {
  const n = names.length;
  if (n < MIN_PLAYERS || n > MAX_PLAYERS) throw new Error('玩家人數不正確');
  const colors = shuffle(COLORS.slice(0, n), rnd); // 隨機分配顏色給座位
  const pieces = [];
  for (let s = 0; s < n; s++) {
    for (const k of KINDS) {
      for (let i = 0; i < k.count; i++) pieces.push({ kind: k.kind, side: colors[s], up: false, energy: ENERGY[k.kind] });
    }
  }
  shuffle(pieces, rnd);
  const captured = {};
  const players = names.map((name, s) => {
    captured[colors[s]] = [];
    return { name, color: colors[s], out: false, kills: 0 };
  });
  const g = {
    rows: 2 * n,
    cols: COLS,
    board: pieces,
    players,
    turn: Math.floor(rnd() * n),
    chain: null, // 連吃中的棋子位置,非 null 時該玩家只能繼續用它吃子
    over: false,
    result: null, // { ranking: [{seat,left,kills,out}], winners: [seat] }
    reason: null,
    idle: 0,
    captures: [], // 吃子紀錄 { kind, side, by }
    captured, // 各顏色被吃掉的棋子
  };
  refill(g, g.turn);
  return g;
}

function canCapture(att, def) {
  if (att.side === def.side || !def.up) return false;
  if (att.kind === 'C') return false; // 炮只能用跳吃
  if (att.kind === 'P' && def.kind === 'K') return true;
  if (att.kind === 'P' && def.kind === 'P') return true; // 兵吃兵不消耗能量
  if (att.kind === 'K' && def.kind === 'P') return false;
  return RANK[att.kind] >= RANK[def.kind] && energyOf(att) >= ENERGY[def.kind];
}

// 攻擊未翻開的棋:先翻開,能吃才吃;炮跳吃只要不是自己顏色就能吃
function hiddenWins(att, def) {
  if (att.side === def.side) return false;
  return att.kind === 'C' ? energyOf(att) >= 1 : canCapture(att, { ...def, up: true });
}
function neighbors(g, i) {
  const r = Math.floor(i / g.cols);
  const c = i % g.cols;
  const out = [];
  if (r > 0) out.push(i - g.cols);
  if (r < g.rows - 1) out.push(i + g.cols);
  if (c > 0) out.push(i - 1);
  if (c < g.cols - 1) out.push(i + 1);
  return out;
}

// 炮沿直線跳過恰好一顆棋後的可吃目標
function cannonTargets(g, i) {
  const r = Math.floor(i / g.cols);
  const c = i % g.cols;
  const out = [];
  for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    let rr = r + dr;
    let cc = c + dc;
    let jumped = false;
    while (rr >= 0 && rr < g.rows && cc >= 0 && cc < g.cols) {
      const t = g.board[rr * g.cols + cc];
      if (t) {
        if (!jumped) jumped = true;
        else {
          if (!t.up || t.side !== g.board[i].side) out.push(rr * g.cols + cc);
          break;
        }
      }
      rr += dr;
      cc += dc;
    }
  }
  return out;
}

// 某顆棋目前可以吃的目標
function captureTargets(g, i) {
  const p = g.board[i];
  if (!p || !p.up) return [];
  const out = neighbors(g, i).filter((n) => g.board[n] && (g.board[n].up ? canCapture(p, g.board[n]) : p.kind !== 'C'));
  if (p.kind === 'C' && energyOf(p) >= 1) out.push(...cannonTargets(g, i));
  return out;
}

function legalMoves(g, seat) {
  const flips = [];
  const moves = [];
  if (g.players[seat].out) return { flips, moves };
  if (g.chain !== null) {
    for (const to of captureTargets(g, g.chain)) moves.push({ from: g.chain, to });
    return { flips, moves };
  }
  const color = g.players[seat].color;
  g.board.forEach((p, i) => {
    if (!p) return;
    if (!p.up) {
      flips.push(i);
      return;
    }
    if (p.side !== color) return;
    for (const n of neighbors(g, i)) if (!g.board[n]) moves.push({ from: i, to: n });
    for (const to of captureTargets(g, i)) moves.push({ from: i, to });
  });
  return { flips, moves };
}

function hasAction(g, seat) {
  const { flips, moves } = legalMoves(g, seat);
  return flips.length > 0 || moves.length > 0;
}

function remaining(g, color) {
  return g.board.reduce((n, p) => n + (p && p.side === color ? 1 : 0), 0);
}

// 排名:未退出 > 剩餘棋數多 > 吃子數多;全部相同則並列
function finish(g, reason, forcedWinner = null) {
  g.over = true;
  g.chain = null;
  g.reason = reason;
  const ranking = g.players
    .map((p, seat) => ({ seat, left: remaining(g, p.color), kills: p.kills, out: p.out }))
    .sort((a, b) => a.out - b.out || b.left - a.left || b.kills - a.kills);
  let winners;
  if (forcedWinner !== null) winners = [forcedWinner];
  else {
    const top = ranking[0];
    winners = ranking
      .filter((r) => r.out === top.out && r.left === top.left && r.kills === top.kills)
      .map((r) => r.seat);
  }
  g.result = { ranking, winners };
}

function activeSeats(g) {
  return g.players.map((p, s) => (p.out ? -1 : s)).filter((s) => s >= 0);
}

// 一次行動(或連吃結束)後:檢查終局條件並換人
function settle(g, seat) {
  for (const p of g.players) {
    if (remaining(g, p.color) === 0) return finish(g, `${p.name} 的棋子被吃光`);
  }
  const active = activeSeats(g);
  if (active.length <= 1) return finish(g, '其他玩家都已離開', active[0] ?? null);
  if (g.chain !== null) {
    g.turn = seat;
    return;
  }
  if (g.idle >= DRAW_LIMIT) return finish(g, `連續 ${DRAW_LIMIT} 步無吃子,依剩餘棋數排名`);
  const n = g.players.length;
  for (let k = 1; k <= n; k++) {
    const s = (seat + k) % n;
    if (!g.players[s].out && hasAction(g, s)) {
      g.turn = s;
      refill(g, s);
      return;
    }
  }
  finish(g, '無人可動,依剩餘棋數排名');
}

function flip(g, seat, idx) {
  if (g.over) return '遊戲已結束';
  if (g.turn !== seat || g.players[seat].out) return '還沒輪到你';
  if (g.chain !== null) return '連吃中,必須繼續吃子';
  const p = Number.isInteger(idx) ? g.board[idx] : null;
  if (!p || p.up) return '不能翻這個位置';
  p.up = true;
  g.idle = 0;
  settle(g, seat);
  return null;
}

function move(g, seat, from, to) {
  if (g.over) return '遊戲已結束';
  if (g.turn !== seat || g.players[seat].out) return '還沒輪到你';
  const ok = legalMoves(g, seat).moves.some((m) => m.from === from && m.to === to);
  if (!ok) return '不合法的走法';
  const target = g.board[to];
  if (target && !target.up) {
    target.up = true; // 攻擊暗棋:先翻開
    if (!hiddenWins(g.board[from], target)) {
      g.idle = 0;
      g.chain = null;
      settle(g, seat);
      return null;
    }
  }
  const att = g.board[from];
  if (target) att.energy = Math.max(0, energyOf(att) - captureCost(att, target));
  g.board[to] = att;
  g.board[from] = null;
  if (target) {
    g.captured[target.side].push(target.kind);
    g.captures.push({ kind: target.kind, side: target.side, by: seat });
    g.players[seat].kills++;
    g.idle = 0;
    g.chain = energyOf(att) > 0 && captureTargets(g, to).length > 0 ? to : null; // 還有能量且還能吃才繼續
  } else {
    g.idle++;
    g.chain = null;
  }
  settle(g, seat);
  return null;
}

// 連吃中途放棄:結束此回合
function endTurn(g, seat) {
  if (g.over) return '遊戲已結束';
  if (g.turn !== seat || g.players[seat].out) return '還沒輪到你';
  if (g.chain === null) return '目前不能結束回合';
  g.chain = null;
  settle(g, seat);
  return null;
}
// 離開:該玩家出局,棋子留在場上
function leave(g, seat) {
  if (g.over || g.players[seat].out) return;
  g.players[seat].out = true;
  if (activeSeats(g).length <= 1) return finish(g, '其他玩家都已離開', activeSeats(g)[0] ?? null);
  if (g.turn === seat) {
    g.chain = null;
    settle(g, seat);
  }
}

// 給玩家看的狀態:未翻開的棋不洩漏身分
function view(g, seat) {
  const mine = seat >= 0 && g.turn === seat && !g.over;
  return {
    rows: g.rows,
    cols: g.cols,
    board: g.board.map((p) => (p ? (p.up ? { kind: p.kind, side: p.side, up: true, energy: energyOf(p), max: p.kind === 'C' ? null : ENERGY[p.kind] } : { up: false }) : null)),
    players: g.players.map((p) => ({ name: p.name, color: p.color, out: p.out, kills: p.kills, left: remaining(g, p.color) })),
    turn: g.turn,
    chain: g.chain,
    captures: g.captures,
    over: g.over,
    result: g.result,
    reason: g.reason,
    idle: g.idle,
    legal: mine ? legalMoves(g, seat) : { flips: [], moves: [] },
  };
}

module.exports = { ENERGY, COLS, MIN_PLAYERS, MAX_PLAYERS, COLORS, DRAW_LIMIT, createGame, legalMoves, flip, move, endTurn, leave, view, canCapture, cannonTargets, captureTargets };
