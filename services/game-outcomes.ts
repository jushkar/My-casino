// These functions are shared by the game handlers and deterministic regression tests.
export function diceRoll(value: number): number {
  return Math.floor(value * 10000) / 100;
}

export function diceOutcome(value: number, target: number, rollOver: boolean) {
  const result = diceRoll(value);
  return { result, won: rollOver ? result >= target : result < target };
}

export function shuffle<T>(deck: T[], floats: readonly number[]): T[] {
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(floats[i] * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export const mineMultiplier = (m: number, r: number) => {
  if (r === 0) return 1.0;
  let prob = 1;
  for (let i = 0; i < r; i++) {
    prob *= (25 - m - i) / (25 - i);
  }
  return Math.max(1.01, Number((0.99 / prob).toFixed(2)));
};

export function minesBoard(count: number, floats: readonly number[]): boolean[] {
  const indices = shuffle(Array.from({ length: 25 }, (_, i) => i), floats);
  const board: boolean[] = Array(25).fill(false);
  for (const index of indices.slice(0, count)) board[index] = true;
  return board;
}

export function blackjackScore(hand: readonly { value: number; rank: string }[]): number {
  let total = hand.reduce((s, c) => s + c.value, 0);
  let aces = hand.filter((c) => c.rank === 'A').length;
  while (total > 21 && aces > 0) {
    total -= 10;
    aces--;
  }
  return total;
}

export function blackjackDealerHand<T extends { value: number; rank: string }>(hand: T[], deck: T[]): T[] {
  const result = [...hand];
  let index = 0;
  while (blackjackScore(result) < 17 && index < deck.length) result.push(deck[index++]);
  return result;
}

export const RED_NUMBERS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);

export function rouletteReturn(bets: Record<string, number>, result: number): number {
  let totalReturn = 0;
  Object.entries(bets).forEach(([spot, amount]) => {
    if (spot === `N_${result}`) totalReturn += amount * 36;
    else if (spot === 'RED' && result !== 0 && RED_NUMBERS.has(result)) totalReturn += amount * 2;
    else if (spot === 'BLACK' && result !== 0 && !RED_NUMBERS.has(result)) totalReturn += amount * 2;
    else if (spot === 'EVEN' && result !== 0 && result % 2 === 0) totalReturn += amount * 2;
    else if (spot === 'ODD' && result !== 0 && result % 2 === 1) totalReturn += amount * 2;
    else if (spot === '1_18' && result >= 1 && result <= 18) totalReturn += amount * 2;
    else if (spot === '19_36' && result >= 19 && result <= 36) totalReturn += amount * 2;
    else if (spot === 'DOZ_1' && result >= 1 && result <= 12) totalReturn += amount * 3;
    else if (spot === 'DOZ_2' && result >= 13 && result <= 24) totalReturn += amount * 3;
    else if (spot === 'DOZ_3' && result >= 25 && result <= 36) totalReturn += amount * 3;
    else if (spot === 'COL_1' && result !== 0 && result % 3 === 1) totalReturn += amount * 3;
    else if (spot === 'COL_2' && result !== 0 && result % 3 === 2) totalReturn += amount * 3;
    else if (spot === 'COL_3' && result !== 0 && result % 3 === 0) totalReturn += amount * 3;
  });

  return totalReturn;
}

export const KENO_TABLE: Record<number, number[]> = {
  1: [0, 3.8],
  2: [0, 1.7, 5.2],
  3: [0, 1.0, 2.8, 25],
  4: [0, 0.5, 2.2, 8.0, 60],
  5: [0, 0.5, 1.4, 4.0, 18, 120],
  6: [0, 0, 1.1, 2.5, 9.0, 50, 250],
  7: [0, 0, 1.0, 2.0, 5.0, 22, 100, 400],
  8: [0, 0, 0.5, 1.6, 3.5, 12, 50, 200, 600],
  9: [0, 0, 0.5, 1.2, 2.5, 8, 30, 120, 400, 800],
  10: [0, 0, 0, 1.1, 2.0, 5, 18, 75, 250, 500, 1000],
};

export function kenoOutcome(selected: number[], floats: readonly number[]) {
  const resultNumbers = shuffle(Array.from({ length: 40 }, (_, i) => i + 1), floats).slice(0, 10);
  const hits = selected.filter(n => resultNumbers.includes(n)).length;
  return { resultNumbers, hits, mult: KENO_TABLE[selected.length]?.[hits] ?? 0 };
}

export function plinkoOutcome(floats: readonly number[], multipliers: readonly number[]) {
  const path = floats.map(value => value >= 0.5 ? 1 : 0);
  const slotIndex = path.filter(step => step === 1).length;
  return { path, slotIndex, multiplier: multipliers[slotIndex] };
}

export function wheelOutcome<T>(value: number, segments: readonly T[]) {
  const index = Math.floor(value * segments.length);
  return { index, segment: segments[index] };
}

export interface BaccaratCard {
  rank: string;
  suit: '♠' | '♥' | '♦' | '♣';
  val: number;
}

const SUITS: ('♠' | '♥' | '♦' | '♣')[] = ['♠', '♥', '♦', '♣'];
const RANKS = [
  { rank: 'A', val: 1 },
  { rank: '2', val: 2 },
  { rank: '3', val: 3 },
  { rank: '4', val: 4 },
  { rank: '5', val: 5 },
  { rank: '6', val: 6 },
  { rank: '7', val: 7 },
  { rank: '8', val: 8 },
  { rank: '9', val: 9 },
  { rank: '10', val: 0 },
  { rank: 'J', val: 0 },
  { rank: 'Q', val: 0 },
  { rank: 'K', val: 0 },
];

export function baccaratScore(cards: readonly BaccaratCard[]): number {
  return cards.reduce((sum, card) => sum + card.val, 0) % 10;
}

export function baccaratOutcome(
  floats: readonly number[], bet: number, selection: 'PLAYER' | 'BANKER' | 'TIE',
  pairSideBet: 'NONE' | 'PLAYER_PAIR' | 'BANKER_PAIR', sideStake: number,
) {
  let cursor = 0;
  const drawCard = (): BaccaratCard => {
    const f1 = floats[cursor++] ?? 0.5;
    const f2 = floats[cursor++] ?? 0.5;
    const rk = RANKS[Math.floor(f1 * RANKS.length)];
    const suit = SUITS[Math.floor(f2 * SUITS.length)];
    return { ...rk, suit };
  };

  const p = [drawCard(), drawCard()];
  const b = [drawCard(), drawCard()];

  const playerPair = p[0].rank === p[1].rank;
  const bankerPair = b[0].rank === b[1].rank;

  let pScore = baccaratScore(p);
  let bScore = baccaratScore(b);

  // Official Macau / Las Vegas Punto Banco Third-Card Tableau
  if (pScore < 8 && bScore < 8) {
    let playerThirdVal: number | null = null;
    if (pScore <= 5) {
      const p3 = drawCard();
      p.push(p3);
      playerThirdVal = p3.val;
    }

    if (playerThirdVal === null) {
      // Player stood on 6 or 7; Banker draws on 0–5
      if (bScore <= 5) b.push(drawCard());
    } else {
      // Banker conditional draw based on Player's 3rd card value
      const pt = playerThirdVal;
      const bankerDraws =
        bScore <= 2 ||
        (bScore === 3 && pt !== 8) ||
        (bScore === 4 && pt >= 2 && pt <= 7) ||
        (bScore === 5 && pt >= 4 && pt <= 7) ||
        (bScore === 6 && (pt === 6 || pt === 7));
      if (bankerDraws) b.push(drawCard());
    }
  }

  pScore = baccaratScore(p);
  bScore = baccaratScore(b);

  const winner: 'PLAYER' | 'BANKER' | 'TIE' =
    pScore > bScore ? 'PLAYER' : bScore > pScore ? 'BANKER' : 'TIE';

  let totalPayout = 0;
  if (selection === winner) {
    const mult = winner === 'PLAYER' ? 2.0 : winner === 'BANKER' ? 1.95 : 9.0;
    totalPayout += bet * mult;
  } else if (winner === 'TIE') {
    totalPayout += bet; // Push refund on Tie for Player/Banker bets
  }

  let pairHit = false;
  if (pairSideBet === 'PLAYER_PAIR' && playerPair) {
    totalPayout += sideStake * 12;
    pairHit = true;
  } else if (pairSideBet === 'BANKER_PAIR' && bankerPair) {
    totalPayout += sideStake * 12;
    pairHit = true;
  }

  return { p, b, pScore, bScore, winner, totalPayout, pairHit };
}

export const PLINKO_TABLE: Record<number, Record<'LOW' | 'MEDIUM' | 'HIGH', number[]>> = {
  8: {
    LOW: [5.6, 2.1, 1.1, 1, 0.5, 1, 1.1, 2.1, 5.6],
    MEDIUM: [13, 3, 1.3, 0.7, 0.4, 0.7, 1.3, 3, 13],
    HIGH: [29, 4, 1.5, 0.3, 0.2, 0.3, 1.5, 4, 29],
  },
  12: {
    LOW: [10, 3, 1.6, 1.4, 1.1, 1, 0.5, 1, 1.1, 1.4, 1.6, 3, 10],
    MEDIUM: [33, 11, 4, 2, 1.1, 0.6, 0.3, 0.6, 1.1, 2, 4, 11, 33],
    HIGH: [170, 24, 8.1, 2, 0.7, 0.2, 0.2, 0.2, 0.7, 2, 8.1, 24, 170],
  },
  16: {
    LOW: [16, 9, 2, 1.4, 1.4, 1.2, 1.1, 1, 0.5, 1, 1.1, 1.2, 1.4, 1.4, 2, 9, 16],
    MEDIUM: [110, 41, 10, 5, 3, 1.5, 1, 0.5, 0.3, 0.5, 1, 1.5, 3, 5, 10, 41, 110],
    HIGH: [1000, 130, 26, 9, 4, 2, 0.2, 0.2, 0.2, 0.2, 0.2, 2, 4, 9, 26, 130, 1000],
  },
};

export function wheelMultipliers(risk: 'LOW' | 'MEDIUM' | 'HIGH', count: 10 | 20 | 30): number[] {
  const segments: number[] = [];
  if (risk === 'LOW') {
    for (let i = 0; i < count; i++) {
      if (i === 0) segments.push(3);
      else if (i % 5 === 0) segments.push(0);
      else if (i % 2 === 0) segments.push(1.5);
      else segments.push(1.2);
    }
  } else if (risk === 'MEDIUM') {
    for (let i = 0; i < count; i++) {
      if (i === 0) segments.push(count === 30 ? 30 : 20);
      else if (i % 6 === 0) segments.push(5);
      else if (i % 3 === 0) segments.push(3);
      else if (i % 2 === 0) segments.push(2);
      else segments.push(0);
    }
  } else {
    // HIGH RISK
    for (let i = 0; i < count; i++) {
      if (i === 0) segments.push(count === 30 ? 50 : count === 20 ? 30 : 10);
      else if (i === Math.floor(count / 2) && count >= 20) segments.push(10);
      else if (i % 5 === 0) segments.push(3);
      else segments.push(0);
    }
  }

  return segments;
}
