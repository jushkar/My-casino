import { randomInt } from 'node:crypto';
import { baccaratOutcome, blackjackDealerHand, blackjackScore, diceOutcome, kenoOutcome, mineMultiplier,
  minesBoard, PLINKO_TABLE, plinkoOutcome, rouletteReturn, shuffle, wheelMultipliers, wheelOutcome } from '../services/game-outcomes.ts';
import { blackjackReturn, crashCashout } from '../services/round-rules.ts';
import { requireValue } from './player-ledger.js';

export const games = ['crash', 'dice', 'mines', 'roulette', 'blackjack', 'baccarat', 'plinko', 'keno', 'wheel'];
export const crashSpeed = 0.075;
const duration = 15 * 60_000;
const uniform = () => randomInt(2 ** 32) / 2 ** 32;
const floats = count => Array.from({ length: count }, uniform);
const validInteger = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
const risks = ['LOW', 'MEDIUM', 'HIGH'];
const otherSpots = ['RED', 'BLACK', 'EVEN', 'ODD', '1_18', '19_36', 'DOZ_1', 'DOZ_2', 'DOZ_3', 'COL_1', 'COL_2', 'COL_3'];
const invalid = 'Choose valid game settings.';
const settled = (state, payout) => ({ state, payout: Math.round(payout), status: 'settled' });
const active = (state, expiresAt) => ({ state, expiresAt, status: 'active' });
const faces = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const shoe = () => shuffle(['♠', '♥', '♦', '♣'].flatMap(suit => faces.map((rank, index) => ({
  rank, suit, value: index === 0 ? 11 : Math.min(10, index + 1),
}))), floats(52));

export function startGame(game, input, bet, now) {
  switch (game) {
    case 'crash': {
      const target = input.autoTarget;
      requireValue(target === null || (typeof target === 'number' && target >= 1.01 && target <= 100), 400, invalid);
      const value = uniform();
      const point = Math.min(10000, Math.max(1, value < 0.01 ? 1 : +(0.99 / (1 - value)).toFixed(2)));
      return active({ point, target }, now + Math.ceil(Math.log(point) / crashSpeed * 1000));
    }
    case 'dice': {
      requireValue(validInteger(input.target, 2, 98) && typeof input.over === 'boolean', 400, invalid);
      const result = diceOutcome(uniform(), input.target, input.over);
      const multiplier = +(99 / (input.over ? 100 - input.target : input.target)).toFixed(4);
      return settled({ ...result, multiplier }, result.won ? bet * multiplier : 0);
    }
    case 'mines':
      requireValue(validInteger(input.mines, 1, 24), 400, invalid);
      return active({ board: minesBoard(input.mines, floats(25)), mines: input.mines, revealed: [] }, now + duration);
    case 'roulette': {
      requireValue(typeof input.spot === 'string' && (/^N_(?:[0-9]|[12][0-9]|3[0-6])$/.test(input.spot)
        || otherSpots.includes(input.spot)), 400, invalid);
      const result = Math.floor(uniform() * 37);
      return settled({ result, spot: input.spot }, rouletteReturn({ [input.spot]: bet }, result));
    }
    case 'blackjack': {
      const [p1, d1, p2, d2, ...deck] = shoe();
      const state = { player: [p1, p2], dealer: [d1, d2], deck, insurance: 0, mainStake: bet };
      if (blackjackScore(state.player) === 21) {
        const push = blackjackScore(state.dealer) === 21;
        return settled({ ...state, result: push ? 'Both Blackjack' : 'Natural Blackjack' }, bet * (push ? 1 : 2.5));
      }
      return active(state, now + duration);
    }
    case 'baccarat': {
      requireValue(['PLAYER', 'BANKER', 'TIE'].includes(input.side) &&
        ['NONE', 'PLAYER_PAIR', 'BANKER_PAIR'].includes(input.pair), 400, invalid);
      const sideStake = input.pair === 'NONE' ? 0 : Math.floor(bet / 400) * 100;
      const result = baccaratOutcome(floats(12), bet, input.side, input.pair, sideStake);
      return { ...settled(result, result.totalPayout), extraStake: sideStake };
    }
    case 'plinko': {
      requireValue([8, 12, 16].includes(input.rows) && risks.includes(input.risk), 400, invalid);
      const result = plinkoOutcome(floats(input.rows), PLINKO_TABLE[input.rows][input.risk]);
      return settled(result, bet * result.multiplier);
    }
    case 'keno': {
      const nums = input.numbers;
      requireValue(Array.isArray(nums) && nums.length >= 1 && nums.length <= 10 && new Set(nums).size === nums.length &&
        nums.every(n => validInteger(n, 1, 40)), 400, invalid);
      const result = kenoOutcome(nums, floats(40));
      return settled(result, bet * result.mult);
    }
    case 'wheel': {
      requireValue([10, 20, 30].includes(input.count) && risks.includes(input.risk), 400, invalid);
      const result = wheelOutcome(uniform(), wheelMultipliers(input.risk, input.count));
      return settled({ ...result, count: input.count }, bet * result.segment);
    }
  }
}

export function finishDue(row, state, now) {
  if (row.game === 'crash') {
    const current = Math.exp(crashSpeed * Math.max(0, now - row.created_at) / 1000);
    const auto = state.target === null ? null : crashCashout(current, state.point, state.target);
    if (auto !== null) return settled({ ...state, result: 'Automatic cashout', multiplier: auto }, row.stake * auto);
    if (now >= row.expires_at) return settled({ ...state, result: 'Crashed', multiplier: state.point }, 0);
  } else if (now >= row.expires_at) {
    return settled({ ...state, result: 'Round expired' }, 0);
  }
  return null;
}

export function playAction(row, state, input, now) {
  const { action } = input;
  if (action === 'leave') return settled({ ...state, result: 'Round abandoned' }, 0);
  if (row.game === 'crash') {
    requireValue(action === 'cashout', 400, 'Choose Cash out or leave the round.');
    const current = Math.exp(crashSpeed * Math.max(0, now - row.created_at) / 1000);
    const mult = crashCashout(current, state.point);
    requireValue(mult !== null, 409, 'Cashout is not available yet or the round ended.');
    return settled({ ...state, result: 'Manual cashout', multiplier: mult }, row.stake * mult);
  }
  if (row.game === 'mines') {
    if (action === 'cashout') {
      requireValue(state.revealed.length > 0, 400, 'Reveal a safe tile before cashout.');
      return settled({ ...state, result: 'Cashed out' }, row.stake * mineMultiplier(state.mines, state.revealed.length));
    }
    requireValue(action === 'pick' && validInteger(input.tile, 0, 24) && !state.revealed.includes(input.tile), 400, 'Choose an unrevealed tile.');
    state.revealed.push(input.tile);
    if (state.board[input.tile]) return settled({ ...state, result: 'Mine hit' }, 0);
    if (state.revealed.length === 25 - state.mines) {
      return settled({ ...state, result: 'Board cleared' }, row.stake * mineMultiplier(state.mines, state.revealed.length));
    }
    return active(state, now + duration);
  }
  requireValue(row.game === 'blackjack' && ['insurance', 'hit', 'stand', 'double'].includes(action), 400, 'Choose a Blackjack action.');
  if (action === 'insurance') {
    requireValue(!state.insurance && state.player.length === 2 && state.dealer[0].rank === 'A', 409, 'Insurance is unavailable.');
    state.insurance = Math.floor(state.mainStake / 200) * 100;
    requireValue(state.insurance > 0, 409, 'Stake is too small for insurance.');
    return { ...active(state, now + duration), extraStake: state.insurance };
  }
  const natural = blackjackScore(state.dealer) === 21;
  let extraStake = 0;
  if (!natural && (action === 'hit' || action === 'double')) {
    if (action === 'double') {
      requireValue(state.player.length === 2, 409, 'Double is available only on the first two cards.');
      extraStake = state.mainStake;
      state.mainStake *= 2;
    }
    state.player.push(state.deck.shift());
    const player = blackjackScore(state.player);
    if (player > 21) return { ...settled({ ...state, result: 'Bust' }, 0), extraStake };
    if (action === 'hit' && player < 21) return active(state, now + duration);
  }
  state.dealer = blackjackDealerHand(state.dealer, state.deck);
  const p = blackjackScore(state.player);
  const d = blackjackScore(state.dealer);
  const returned = blackjackReturn(state.mainStake, state.insurance, p, d, natural);
  return { ...settled({ ...state, result: natural ? 'Dealer Blackjack' : 'Hand settled' }, returned), extraStake };
}

export function viewRound(row, now) {
  const state = JSON.parse(row.state);
  const playing = row.status === 'active';
  let view = state;
  if (row.game === 'crash') {
    view = playing ? { target: state.target } : { result: state.result, multiplier: state.multiplier, point: state.point };
  } else if (row.game === 'mines') {
    view = { mines: state.mines, revealed: state.revealed, result: state.result,
      ...(playing ? {} : { board: state.board }) };
  } else if (row.game === 'blackjack') {
    view = { player: state.player, dealer: playing ? state.dealer.slice(0, 1) : state.dealer,
      insurance: state.insurance / 100, result: state.result };
  } else if (row.game === 'baccarat') {
    const { totalPayout, ...publicState } = state;
    view = publicState;
  }
  return { id: row.id, game: row.game, status: row.status, revision: row.revision, stake: row.stake / 100,
    payout: row.payout / 100, startedAt: row.created_at, serverNow: now, view };
}
