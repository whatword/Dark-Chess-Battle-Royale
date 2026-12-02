'use strict';
// 暗棋 AI:只使用玩家看得到的資訊(翻開的棋、已被吃的棋),不偷看暗棋。
const Game = require('./game');

const VALUE = { K: 30, A: 20, E: 12, R: 8, H: 5, C: 6, P: 2 };
const COUNT = { K: 1, A: 2, E: 2, R: 2, H: 2, C: 2, P: 5 };
const EPS = 1e-6;

// 尚未現身的棋(暗棋堆裡可能的身分)
function unknownPool(g) {
  const left = {};
  for (const p of g.players) {
    left[p.color] = {};
    for (const k in COUNT) left[p.color][k] = COUNT[k];
    for (const k of g.captured[p.color]) left[p.color][k]--;
  }
  for (const p of g.board) if (p && p.up) left[p.side][p.kind]--;
  const pool = [];
  for (const side in left) for (const kind in left[side]) for (let i = 0; i < left[side][kind]; i++) pool.push({ kind, side });
  return pool;
}

const manhattan = (g, a, b) =>
  Math.abs(Math.floor(a / g.cols) - Math.floor(b / g.cols)) + Math.abs((a % g.cols) - (b % g.cols));

// 該棋子下一個自己回合開始時的能量狀態(補滿,炮 +1)
const refilled = (p) => ({ ...p, energy: p.kind === 'C' ? (p.energy ?? Game.ENERGY.C) + 1 : Game.ENERGY[p.kind] });
// 吃掉 target 後攻擊者剩餘能量(對應 game.js 的扣能量規則)
function energyAfter(att, target) {
  const e = att.energy ?? Game.ENERGY[att.kind];
  if (att.kind === 'C') return Math.max(0, e - 1);
  if (att.kind === 'P') return target.kind === 'K' ? 0 : target.kind === 'P' ? e : Math.max(0, e - Game.ENERGY[target.kind]);
  return Math.max(0, e - Game.ENERGY[target.kind]);
}
// 棋子 i 在 board 上是否會被其他玩家的明棋吃掉
function threatened(g, board, i) {
  const sim = { ...g, board: board.map((p) => (p && p.up && p.side !== board[i].side ? refilled(p) : p)) };
  const me = board[i];
  for (let j = 0; j < board.length; j++) {
    const p = board[j];
    if (!p || !p.up || p.side === me.side) continue;
    if (Game.captureTargets(sim, j).includes(i)) return true;
  }
  return false;
}

// 機率加權:攻擊暗棋時,贏到的期待價值
function hiddenAttackValue(att, pool) {
  if (!pool.length) return 0;
  let sum = 0;
  for (const c of pool) {
    if (c.side === att.side) continue;
    const wins = att.kind === 'C' ? true : Game.canCapture(att, { ...c, up: true });
    sum += wins ? VALUE[c.kind] : -VALUE[att.kind] * 0.3; // 輸了身分暴露
  }
  return sum / pool.length;
}

function scoreMove(g, seat, mv, pool) {
  const color = g.players[seat].color;
  const att = g.board[mv.from];
  const target = g.board[mv.to];
  let score = 0;
  const board = g.board.slice();
  if (target && !target.up) {
    score += hiddenAttackValue(att, pool);
    board[mv.to] = att; // 簡化:假設攻擊後佔位,供危險評估
  } else {
    if (target) {
      score += VALUE[target.kind] * 1.2;
      // 連吃潛力:扣能量後的攻擊者在新位置還能吃什麼
      const spent = { ...att, energy: energyAfter(att, target) };
      const after = g.board.slice();
      after[mv.to] = spent;
      after[mv.from] = null;
      const follow = Game.captureTargets({ ...g, board: after }, mv.to).map((t) => after[t]);
      if (follow.length) score += Math.max(...follow.map((t) => (t.up ? VALUE[t.kind] : 3))) * 0.5;
      if (att.kind === 'C') score -= 0.5; // 炮的能量要靠累積,花掉就少一次機會
    }
    board[mv.to] = att;
  }
  board[mv.from] = null;
  const wasThreatened = threatened(g, g.board, mv.from);
  const nowThreatened = threatened(g, board, mv.to);
  if (nowThreatened) score -= VALUE[att.kind] * (target ? 0.6 : 1);
  if (wasThreatened) score += VALUE[att.kind] * 0.8;
  // 沒有吃子時,靠近打得過的敵棋
  if (!target) {
    let before = Infinity;
    let after = Infinity;
    board.forEach((p, j) => {
      if (!p || !p.up || p.side === color) return;
      if (att.kind !== 'C' && !Game.canCapture(att, p)) return;
      before = Math.min(before, manhattan(g, mv.from, j));
      after = Math.min(after, manhattan(g, mv.to, j));
    });
    if (before < Infinity) score += 0.3 * (before - after);
  }
  return score;
}

function scoreFlip(g, seat, idx, pool) {
  if (!pool.length) return 0.5;
  const color = g.players[seat].color;
  const r = Math.floor(idx / g.cols);
  const c = idx % g.cols;
  const adj = [];
  if (r > 0) adj.push(idx - g.cols);
  if (r < g.rows - 1) adj.push(idx + g.cols);
  if (c > 0) adj.push(idx - 1);
  if (c < g.cols - 1) adj.push(idx + 1);
  let sum = 0;
  for (const cand of pool) {
    let s = cand.side === color ? 1 : 0;
    const up = { ...cand, up: true };
    for (const n of adj) {
      const q = g.board[n];
      if (!q || !q.up) continue;
      if (q.side === color && cand.side !== color && Game.canCapture(refilled(up), q)) s -= VALUE[q.kind] * 0.5;
      if (q.side === color && cand.side !== color && Game.canCapture(refilled(q), up)) s += VALUE[cand.kind] * 0.5;
    }
    sum += s;
  }
  return 0.5 + sum / pool.length;
}

// 回傳 { flip: idx } 或 { move: { from, to } };無可動作回傳 null
function choose(g, seat, rnd = Math.random) {
  const { flips, moves } = Game.legalMoves(g, seat);
  const pool = unknownPool(g);
  const options = [];
  for (const mv of moves) options.push({ act: { move: mv }, score: scoreMove(g, seat, mv, pool) });
  if (g.chain === null) for (const idx of flips) options.push({ act: { flip: idx }, score: scoreFlip(g, seat, idx, pool) });
  if (!options.length) return null;
  let best = null;
  for (const o of options) {
    const s = o.score + rnd() * 0.5 + EPS;
    if (!best || s > best.s) best = { s, act: o.act };
  }
  return best.act;
}

module.exports = { choose, unknownPool };
