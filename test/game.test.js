'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Game = require('../game');

// 空棋盤的 3 人局,座位 0=R、1=B、2=G
const empty = (n = 3) => {
  const g = Game.createGame(['a', 'b', 'c', 'd'].slice(0, n));
  g.board = new Array(g.rows * g.cols).fill(null);
  g.turn = 0;
  g.players.forEach((p, i) => (p.color = Game.COLORS[i])); // 固定座位顏色,方便測試
  g.captured = Object.fromEntries(Game.COLORS.slice(0, n).map((c) => [c, []]));
  return g;
};
const put = (g, i, kind, side, up = true) => (g.board[i] = { kind, side, up });

test('board size and colors scale with players', () => {
  for (const n of [2, 3, 4]) {
    const g = Game.createGame(['a', 'b', 'c', 'd'].slice(0, n));
    assert.equal(g.board.length, 16 * n);
    assert.equal(g.rows * g.cols, 16 * n);
    assert.equal(new Set(g.board.map((p) => p.side)).size, n);
    assert.ok(g.board.every((p) => !p.up));
  }
});

test('rejects bad player counts', () => {
  assert.throws(() => Game.createGame(['a']));
  assert.throws(() => Game.createGame(['a', 'b', 'c', 'd', 'e']));
});

test('flip advances turn, wrong turn rejected', () => {
  const g = Game.createGame(['a', 'b', 'c']);
  const seat = g.turn;
  assert.ok(Game.flip(g, (seat + 1) % 3, 0));
  assert.equal(Game.flip(g, seat, 0), null);
  assert.equal(g.turn, (seat + 1) % 3);
});

test('pawn captures king, king cannot capture pawn', () => {
  const g = empty();
  put(g, 0, 'P', 'R'); put(g, 1, 'K', 'B'); put(g, 20, 'P', 'G');
  assert.equal(Game.move(g, 0, 0, 1), null);
  const h = empty();
  put(h, 0, 'K', 'R'); put(h, 1, 'P', 'B'); put(h, 20, 'P', 'G');
  assert.ok(Game.move(h, 0, 0, 1));
});

test('cannon jumps one screen, face-down screen ok, no adjacent capture', () => {
  const g = empty();
  put(g, 0, 'C', 'R'); put(g, 2, 'P', 'B', false); put(g, 4, 'K', 'G'); put(g, 30, 'P', 'B');
  assert.equal(Game.move(g, 0, 0, 4), null);
  assert.deepEqual(g.captured.G, ['K']);
  const h = empty();
  put(h, 0, 'C', 'R'); put(h, 1, 'P', 'B'); put(h, 30, 'P', 'G');
  assert.ok(Game.move(h, 0, 0, 1));
});

test('chain capture is forced and keeps the turn', () => {
  const g = empty();
  put(g, 0, 'R', 'R');
  put(g, 1, 'P', 'B');
  put(g, 2, 'P', 'G'); // 吃完 B 後,位置 1 的俥可再吃位置 2
  put(g, 30, 'P', 'B'); put(g, 31, 'P', 'G');
  assert.equal(Game.move(g, 0, 0, 1), null);
  assert.equal(g.turn, 0);
  assert.equal(g.chain, 1);
  const { flips, moves } = Game.legalMoves(g, 0);
  assert.deepEqual(flips, []);
  assert.deepEqual(moves, [{ from: 1, to: 2 }]);
  assert.ok(Game.flip(g, 0, 3));
  assert.equal(Game.move(g, 0, 1, 2), null);
  assert.equal(g.chain, null);
  assert.equal(g.turn, 1);
  assert.equal(g.players[0].kills, 2);
});

test('chain can continue with cannon jump', () => {
  const g = empty();
  put(g, 0, 'C', 'R'); g.board[0].energy = 2; put(g, 1, 'P', 'R'); put(g, 2, 'A', 'B'); put(g, 3, 'P', 'G'); put(g, 4, 'K', 'B');
  put(g, 30, 'P', 'B'); put(g, 31, 'P', 'G');
  assert.equal(Game.move(g, 0, 0, 2), null);
  assert.equal(g.chain, 2);
  assert.equal(g.turn, 0);
  assert.equal(Game.move(g, 0, 2, 4), null);
  assert.equal(g.chain, null);
  assert.deepEqual(g.captured.B, ['A', 'K']);
});

test('game ends when a color is wiped out; most remaining pieces wins', () => {
  const g = empty();
  put(g, 0, 'R', 'R'); put(g, 1, 'P', 'B'); // 黑只剩一顆
  put(g, 20, 'P', 'R');
  put(g, 22, 'P', 'G'); put(g, 23, 'P', 'G'); put(g, 24, 'P', 'G'); put(g, 25, 'P', 'G');
  assert.equal(Game.move(g, 0, 0, 1), null);
  assert.equal(g.over, true);
  assert.match(g.reason, /b/);
  assert.deepEqual(g.result.winners, [2]); // G 剩 4 顆 > R 剩 2 顆
  assert.equal(g.result.ranking[2].seat, 1);
});

test('tie on remaining falls to kills', () => {
  const g = empty();
  put(g, 0, 'R', 'R'); put(g, 1, 'P', 'B');
  put(g, 20, 'P', 'R'); put(g, 22, 'P', 'G'); put(g, 23, 'P', 'G');
  Game.move(g, 0, 0, 1);
  // R 剩 2 顆、吃 1;G 剩 2 顆、吃 0,同剩餘數時吃子多者勝
  assert.deepEqual(g.result.winners, [0]);
});

test('leaving: pieces stay, turn skips, last one standing wins', () => {
  const g = empty();
  put(g, 0, 'P', 'R'); put(g, 10, 'P', 'B'); put(g, 20, 'P', 'G');
  Game.leave(g, 0);
  assert.equal(g.over, false);
  assert.equal(g.turn, 1);
  Game.leave(g, 1);
  assert.equal(g.over, true);
  assert.deepEqual(g.result.winners, [2]);
  assert.equal(g.board[0].side, 'R');
});

test('view hides face-down identities', () => {
  const g = Game.createGame(['a', 'b']);
  assert.ok(Game.view(g, 0).board.every((p) => Object.keys(p).length === 1));
});
test('attacking a face-down piece: wins and chains when stronger', () => {
  const g = empty();
  put(g, 0, 'R', 'R'); put(g, 1, 'P', 'B', false); put(g, 2, 'P', 'G', false);
  put(g, 30, 'P', 'B'); put(g, 31, 'P', 'G');
  assert.equal(Game.move(g, 0, 0, 1), null);
  assert.equal(g.board[1].kind, 'R');
  assert.equal(g.chain, 1);
  assert.equal(g.turn, 0);
  assert.equal(Game.move(g, 0, 1, 2), null);
  assert.equal(g.players[0].kills, 2);
});
test('attacking a face-down piece: loses by only flipping it, turn ends', () => {
  const g = empty();
  put(g, 0, 'P', 'R'); put(g, 1, 'K', 'B', false); put(g, 30, 'P', 'G');
  g.board[1] = { kind: 'A', side: 'B', up: false };
  assert.equal(Game.move(g, 0, 0, 1), null);
  assert.equal(g.board[0].kind, 'P');
  assert.equal(g.board[1].up, true);
  assert.equal(g.chain, null);
  assert.equal(g.turn, 1);
  assert.equal(g.players[0].kills, 0);
});
test('cannon jumps onto a face-down piece of another color', () => {
  const g = empty();
  put(g, 0, 'C', 'R'); put(g, 1, 'P', 'B', false); put(g, 2, 'K', 'G', false); put(g, 30, 'P', 'B');
  assert.equal(Game.move(g, 0, 0, 2), null);
  assert.equal(g.board[2].kind, 'C');
});

test('energy: 士 eats 象 then cannot chain onto 馬', () => {
  const g = empty();
  put(g, 0, 'A', 'R'); put(g, 1, 'E', 'B'); put(g, 2, 'H', 'G'); put(g, 30, 'P', 'B'); put(g, 31, 'P', 'G');
  assert.equal(Game.move(g, 0, 0, 1), null);
  assert.equal(g.board[1].energy, 1);
  assert.equal(g.chain, null);
  assert.equal(g.turn, 1);
});
test('energy: refilled at the start of own turn', () => {
  const g = empty(2);
  put(g, 0, 'A', 'R'); put(g, 1, 'E', 'B'); put(g, 2, 'H', 'B'); put(g, 30, 'P', 'B');
  Game.move(g, 0, 0, 1);
  assert.equal(g.turn, 1);
  Game.move(g, 1, 30, 31);
  assert.equal(g.turn, 0);
  assert.equal(g.board[1].energy, 5);
});
test('energy: 兵 eats 將 and drops to 0; 兵 eats 兵 is free', () => {
  const g = empty();
  put(g, 0, 'P', 'R'); put(g, 1, 'K', 'B'); put(g, 30, 'P', 'B'); put(g, 31, 'P', 'G');
  Game.move(g, 0, 0, 1);
  assert.equal(g.board[1].energy, 0);
  const h = empty();
  put(h, 0, 'P', 'R'); put(h, 1, 'P', 'B'); put(h, 2, 'P', 'G'); put(h, 30, 'P', 'B'); put(h, 31, 'P', 'G');
  Game.move(h, 0, 0, 1);
  assert.equal(h.board[1].energy, 1);
  assert.equal(h.chain, 1);
});
test('energy: cannon costs 1 per capture, +1 per turn, needs energy', () => {
  const g = empty(2);
  put(g, 0, 'C', 'R'); put(g, 1, 'P', 'R'); put(g, 2, 'K', 'B'); put(g, 30, 'P', 'B');
  g.board[0].energy = 0;
  assert.deepEqual(Game.legalMoves(g, 0).moves.filter((m) => m.from === 0 && m.to === 2), []);
  g.board[0].energy = 1;
  assert.equal(Game.move(g, 0, 0, 2), null);
  assert.equal(g.board[2].energy, 0);
  assert.equal(g.chain, null);
  Game.move(g, 1, 30, 31);
  assert.equal(g.board[2].energy, 1);
});
test('colors are randomly assigned to seats', () => {
  const seen = new Set();
  for (let i = 0; i < 50; i++) seen.add(Game.createGame(['a', 'b']).players[0].color);
  assert.deepEqual([...seen].sort(), ['B', 'R']);
});
test('face-down cannon gains no energy; captures are logged with captor', () => {
  const g = empty(2);
  put(g, 0, 'C', 'R', false); put(g, 5, 'P', 'B'); put(g, 20, 'P', 'R');
  g.board[0].energy = 1;
  Game.move(g, 0, 20, 21); // 紅方走子,換黑方
  Game.move(g, 1, 5, 6); // 黑方走子,輪回紅方並補能量
  assert.equal(g.board[0].energy, 1); // 未翻開,不 +1
  g.board[0].up = true;
  Game.move(g, 0, 21, 22);
  Game.move(g, 1, 6, 7);
  assert.equal(g.board[0].energy, 2); // 翻開後才 +1
  const h = empty();
  put(h, 0, 'R', 'R'); put(h, 1, 'P', 'B'); put(h, 30, 'P', 'G');
  Game.move(h, 0, 0, 1);
  assert.deepEqual(h.captures, [{ kind: 'P', side: 'B', by: 0 }]);
});
test('chain ends when the attacker energy reaches 0', () => {
  const g = empty();
  put(g, 0, 'H', 'R'); put(g, 1, 'H', 'B'); put(g, 2, 'P', 'G'); put(g, 30, 'P', 'B');
  g.board[0].energy = 2;
  assert.equal(Game.move(g, 0, 0, 1), null); // 傌吃傌,能量 2 -> 0
  assert.equal(g.chain, null);
  assert.equal(g.turn, 1);
});
