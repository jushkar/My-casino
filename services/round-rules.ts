export function isValidStake(amount: number): boolean {
  return Number.isFinite(amount) && amount >= 0.01 && Number.isSafeInteger(Math.round(amount * 100)) &&
    Math.abs(amount - Number(amount.toFixed(2))) < 1e-9;
}

export function crashCashout(current: number, crashPoint: number, autoTarget?: number): number | null {
  if (autoTarget !== undefined) {
    return autoTarget >= 1.01 && autoTarget < crashPoint && current >= autoTarget ? autoTarget : null;
  }
  if (current < 1.01 || current >= crashPoint) return null;
  // Round down to avoid crediting a multiplier that the round never reached.
  return Math.floor(current * 100) / 100;
}

export function blackjackReturn(stake: number, insurance: number, player: number, dealer: number, dealerNatural: boolean): number {
  if (dealerNatural) return insurance * 3;
  if (player > 21) return 0;
  if (dealer > 21 || player > dealer) return stake * 2;
  return player === dealer ? stake : 0;
}
