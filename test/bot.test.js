'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Game = require('../game');
const Bot = require('../bot');

test('bots play full games with only legal actions', () => {
  for (const n of [2, 3, 4]) {
    for (let round = 0; round < 20; round++) {
      const g = Game.createGame(['a', 'b', 'c', 'd'].slice(0, n));
      let steps = 0;
      while (!g.over) {
        assert.ok(++steps < 5000, 'game did not terminate');
        const act = Bot.choose(g, g.turn);
        assert.ok(act, 'bot found no action');
        const err = act.flip !== undefined ? Game.flip(g, g.turn, act.flip) : Game.move(g, g.turn, act.move.from, act.move.to);
        assert.equal(err, null);
      }
    }
  }
});

test('bot takes a free capture of a face-up piece', () => {
  const g = Game.createGame(['a', 'b']);
  g.board = new Array(g.rows * g.cols).fill(null);
  g.turn = 0;
  g.players[0].color = 'R';
  g.players[1].color = 'B';
  g.board[0] = { kind: 'A', side: 'R', up: true };
  g.board[1] = { kind: 'R', side: 'B', up: true };
  g.board[20] = { kind: 'P', side: 'B', up: false };
  const act = Bot.choose(g, 0, () => 0);
  assert.deepEqual(act, { move: { from: 0, to: 1 } });
});

test('unknownPool counts only hidden pieces', () => {
  const g = Game.createGame(['a', 'b']);
  assert.equal(Bot.unknownPool(g).length, 32);
  g.board[0].up = true;
  assert.equal(Bot.unknownPool(g).length, 31);
});
