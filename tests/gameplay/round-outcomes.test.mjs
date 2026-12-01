import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameType } from '../../types.ts';
import { SimulationEngine, generateProvablyFairFloats } from '../../services/engine.ts';
import { blackjackReturn, crashCashout } from '../../services/round-rules.ts';
import {
  baccaratOutcome, blackjackDealerHand, blackjackScore, diceOutcome, diceRoll,
  kenoOutcome, mineMultiplier, minesBoard, plinkoOutcome, rouletteReturn, wheelOutcome,
} from '../../services/game-outcomes.ts';

test('reserved rounds survive reload and settle an abandonment exactly once', t => {
  const memory = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: key => memory.get(key) ?? null,
      setItem: (key, value) => memory.set(key, value),
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });

  for (const game of [GameType.CRASH, GameType.MINES, GameType.BLACKJACK]) {
    memory.clear();
    const before = new SimulationEngine();
    const input = before.peekNextRandom();
    const id = before.reserveRound(game, 100.01);
    assert.ok(id);
    assert.equal(before.reserveRound(game, 10), null);
    if (game === GameType.BLACKJACK) {
      assert.equal(before.extendRound(id, 50), true);
      assert.equal(before.extendRound(id, 100.01), true);
    }
    const stake = game === GameType.BLACKJACK ? 250.02 : 100.01;
    const restarted = new SimulationEngine();
    assert.equal(restarted.getSession().balance, +(25000 - stake).toFixed(2));
    assert.equal(restarted.getSession().nonce, 1);
    assert.equal(restarted.finishRound(id, 10, 'Duplicate'), null);
    assert.equal(new SimulationEngine().getSession().history.length, 1);
    const [record] = restarted.getSession().history;
    assert.deepEqual([record.gameType, record.betAmount, record.payoutAmount, record.nonce, record.resultInput],
      [game, stake, 0, 0, input]);
    const nextId = restarted.reserveRound(game, 10);
    assert.ok(nextId);
    assert.equal(restarted.finishRound(nextId, 2, 'Next round').payoutAmount, 20);
    assert.equal(new SimulationEngine().getSession().history.length, 2);
  }
});

test('recorded input uses the recorded nonce for unreserved legacy settlement too', () => {
  const engine = new SimulationEngine();
  const { serverSeed, clientSeed, nonce } = engine.getSession();
  const expected = generateProvablyFairFloats(serverSeed, clientSeed, nonce, 1)[0];
  assert.ok(engine.deductStake(10));
  const result = engine.settleDeductedBet(GameType.MINES, 10, 0);
  assert.equal(result.resultInput, expected);
  assert.equal(result.nonce, nonce);
});

test('game handlers share these deterministic boundary, draw, and payout rules', () => {
  assert.deepEqual(diceOutcome(0.499999, 50, true), { result: 49.99, won: false });
  assert.deepEqual(diceOutcome(0.5, 50, true), { result: 50, won: true });
  assert.equal(diceRoll(0.499999), 49.99);
  const board = minesBoard(3, Array(25).fill(0.999));
  assert.deepEqual(board.slice(0, 4), [true, true, true, false]);
  assert.equal(board.filter(Boolean).length, 3);
  assert.equal(mineMultiplier(3, 1), 1.13);
  assert.equal(rouletteReturn({ N_0: 10, RED: 10, EVEN: 10 }, 0), 360);
  assert.equal(rouletteReturn({ N_1: 10, RED: 10, COL_1: 10, EVEN: 10 }, 1), 410);
  const keno = kenoOutcome([1, 2, 40], Array(40).fill(0.999));
  assert.deepEqual(keno.resultNumbers, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(keno.hits, 2);
  assert.equal(keno.mult, 2.8);
  const plinko = plinkoOutcome([0.49, 0.5, 0.75], [9, 1, 2, 9]);
  assert.deepEqual(plinko, { path: [0, 1, 1], slotIndex: 2, multiplier: 2 });
  assert.deepEqual(wheelOutcome(0.999, [3, 0, 1.5]), { index: 2, segment: 1.5 });
  const score = (...ranks) => ranks.map(value => ({ rank: value === 11 ? 'A' : String(value), value }));
  assert.equal(blackjackScore(score(11, 11, 9)), 21);
  assert.equal(blackjackScore(blackjackDealerHand(score(10, 6), score(4, 10))), 20);
  assert.deepEqual(blackjackDealerHand(score(11, 6), score(4)), score(11, 6));
  assert.equal(blackjackReturn(10, 5, 19, 21, true), 15);
  const baccarat = baccaratOutcome([0, 0, 0, 0, 0.99, 0, 0.99, 0, 0.45, 0, 0.99, 0], 100, 'PLAYER', 'PLAYER_PAIR', 25);
  assert.deepEqual([baccarat.winner, baccarat.p.length, baccarat.b.length, baccarat.totalPayout, baccarat.pairHit],
    ['PLAYER', 3, 3, 500, true]);
  assert.equal(crashCashout(1.5, 2), 1.5);
  assert.equal(crashCashout(2.2, 2, 1.5), 1.5);
  assert.equal(crashCashout(2.2, 2), null);
});
