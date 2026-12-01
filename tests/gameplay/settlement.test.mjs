import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SimulationEngine } from '../../services/engine.ts';
import { blackjackReturn, crashCashout, isValidStake } from '../../services/round-rules.ts';
import { GameType } from '../../types.ts';

const settledUpfront = [GameType.DICE, GameType.ROULETTE, GameType.BACCARAT, GameType.PLINKO, GameType.KENO, GameType.WHEEL];

test('accepted wagers settle and repeat in all nine game ledgers with one nonce per result', () => {
  const engine = new SimulationEngine();
  const games = [...settledUpfront, GameType.CRASH, GameType.MINES, GameType.BLACKJACK];
  const start = engine.getSession().balance;
  let total = 0;
  for (const game of games) {
    for (const multiplier of [0, 1.95]) {
      const stake = 123;
      const before = engine.getSession().balance;
      let result;
      if (settledUpfront.includes(game)) {
        result = engine.placeBet(game, stake, multiplier);
      } else {
        assert.equal(engine.deductStake(stake), true);
        result = engine.settleDeductedBet(game, stake, multiplier);
      }
      const payout = Number((stake * multiplier).toFixed(2));
      assert.equal(result.gameType, game);
      assert.equal(result.nonce, total++);
      assert.equal(result.payoutAmount, payout);
      assert.equal(result.balanceAfter, Number((before - stake + payout).toFixed(2)));
    }
    assert.equal(engine.getSession().gameStats[game].bets, 2);
  }
  const session = engine.getSession();
  assert.equal(session.history.length, 18);
  assert.equal(session.balance, Number((start - session.totalWagered + session.totalPayout).toFixed(2)));
});

test('invalid and unaffordable stakes change neither credits nor history', () => {
  const engine = new SimulationEngine();
  const before = structuredClone(engine.getSession());
  for (const invalid of [0, -2, Infinity, NaN, 0.001, 42.123]) {
    assert.equal(isValidStake(invalid), false);
    assert.equal(engine.deductStake(invalid), false);
    assert.equal(engine.placeBet(GameType.DICE, invalid, 1.98).id, 'ERR');
  }
  assert.equal(engine.deductStake(before.balance + 1), false);
  assert.equal(engine.placeBet(GameType.DICE, before.balance + 1, 1.98).id, 'ERR_BAL');
  assert.deepEqual(engine.getSession(), before);
});

test('Crash manual timing and configured automatic cashout use the same round boundary', () => {
  assert.equal(crashCashout(1.41, 2), 1.41);
  assert.equal(crashCashout(1.419, 2), 1.41);
  assert.equal(crashCashout(2, 2), null);
  assert.equal(crashCashout(2.1, 2), null);
  assert.equal(crashCashout(1.005, 2), null);
  assert.equal(crashCashout(1.4, 2, 1.5), null);
  assert.equal(crashCashout(2.1, 2, 1.5), 1.5);
  assert.equal(crashCashout(2.1, 2, 2), null);
});

test('Blackjack settles insurance together with the main wager and respects dealer naturals', () => {
  assert.equal(blackjackReturn(100, 50, 21, 21, true), 150);
  assert.equal(blackjackReturn(100, 0, 21, 21, true), 0);
  assert.equal(blackjackReturn(100, 50, 18, 22, false), 200);
  assert.equal(blackjackReturn(100, 50, 18, 18, false), 100);
  assert.equal(blackjackReturn(100, 50, 22, 22, false), 0);
});
