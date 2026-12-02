import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { PlayerError, errorText, playerFetch, usePlayer } from '../services/player';

export const gameNames = {
  crash: 'Crash', dice: 'Dice', mines: 'Mines', roulette: 'Roulette', blackjack: 'Blackjack',
  baccarat: 'Baccarat', plinko: 'Plinko', keno: 'Keno', wheel: 'Wheel',
};
export type AccountGameId = keyof typeof gameNames;
interface Card { rank: string; suit: string }
interface RoundView {
  result?: number | string; won?: boolean; multiplier?: number; revealed?: number[]; board?: boolean[];
  player?: Card[]; dealer?: Card[]; insurance?: number; path?: number[]; slotIndex?: number;
  p?: Card[]; b?: Card[]; winner?: string; hits?: number; resultNumbers?: number[]; index?: number; segment?: number;
}
interface Round {
  id: string; revision: number; status: 'active' | 'settled'; stake: number; payout: number;
  startedAt: number; serverNow: number; view: RoundView;
}
interface Overview { round: Round | null; balance: number; activeGame: AccountGameId | null }

const spots = ['RED', 'BLACK', 'EVEN', 'ODD', '1_18', '19_36', 'DOZ_1', 'DOZ_2', 'DOZ_3', 'COL_1', 'COL_2', 'COL_3'];
const deckText = (hand: Card[] = []) => hand.map(card => card.rank + card.suit).join('  ');
const credits = (amount: number) => amount.toLocaleString('en-US', { maximumFractionDigits: 2 });

function select(label: string, name: string, values: (string | number)[], initial?: string | number) {
  return <label>{label}<select name={name} defaultValue={initial}>
    {values.map(value => <option key={value} value={value}>{value}</option>)}
  </select></label>;
}

function options(game: AccountGameId, data: FormData, numbers: number[]) {
  const numeric = (key: string) => Number(data.get(key));
  switch (game) {
    case 'crash': return { autoTarget: data.get('auto') ? numeric('auto') : null };
    case 'dice': return { target: numeric('target'), over: data.get('mode') === 'Over' };
    case 'mines': return { mines: numeric('mines') };
    case 'blackjack': return {};
    case 'roulette': return { spot: data.get('spot') };
    case 'baccarat': return { side: data.get('side'), pair: data.get('pair') };
    case 'plinko': return { rows: numeric('rows'), risk: data.get('risk') };
    case 'keno': return { numbers };
    case 'wheel': return { count: numeric('count'), risk: data.get('risk') };
  }
}

function resultText(game: AccountGameId, view: RoundView): string {
  if (game === 'dice') return `Roll ${view.result} · ${view.won ? 'Won' : 'Lost'}`;
  if (game === 'roulette') return 'Winning pocket ' + view.result;
  if (game === 'baccarat') return `${view.winner} · Player ${deckText(view.p)} · Banker ${deckText(view.b)}`;
  if (game === 'plinko') return `Slot ${(view.slotIndex ?? 0) + 1} · ${view.multiplier}×`;
  if (game === 'keno') return `${view.hits} hits · Draw: ${view.resultNumbers?.join(', ')}`;
  if (game === 'wheel') return `Segment ${(view.index ?? 0) + 1} · ${view.segment}×`;
  return `${view.result ?? 'Settled'}${view.multiplier ? ' · ' + view.multiplier + '×' : ''}`;
}

export default function AccountGame({ game }: { game: AccountGameId }) {
  const { player, post, updateBalance } = usePlayer();
  const [overview, setOverview] = useState<Overview>();
  const [message, notice] = useState('');
  const [busy, setBusy] = useState(false);
  const [numbers, setNumbers] = useState<number[]>([]);
  const [multiplier, showMultiplier] = useState(1);
  const gate = useRef(false);
  const sequence = useRef(0);
  const retry = useRef<{ signature: string; id: string }>();
  const round = overview?.round;
  const active = round?.status === 'active';
  const apply = (result: Overview) => {
    setOverview(result);
    updateBalance(result.balance);
  };

  useEffect(() => {
    let mounted = true;
    const refresh = async () => {
      const current = ++sequence.current;
      try {
        const result = await playerFetch<Overview>('games/' + game);
        if (mounted && current === sequence.current && !gate.current) apply(result);
      } catch (error) {
        if (mounted && game !== 'crash') notice(errorText(error));
      }
    };
    void refresh();
    const timer = game === 'crash' ? window.setInterval(() => { if (!gate.current) void refresh(); }, 400) : undefined;
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    return () => {
      mounted = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [game]);

  useEffect(() => {
    if (!active || !round || game !== 'crash') return;
    const received = performance.now();
    const elapsed = Math.max(0, round.serverNow - round.startedAt);
    const tick = () => showMultiplier(Math.exp(0.075 * (elapsed + performance.now() - received) / 1000));
    tick();
    const timer = window.setInterval(tick, 50);
    return () => window.clearInterval(timer);
  }, [game, active, round]);

  async function send(values: object) {
    if (gate.current) return;
    gate.current = true;
    ++sequence.current;
    setBusy(true);
    notice('');
    const signature = JSON.stringify(values);
    if (retry.current?.signature !== signature) retry.current = { signature, id: crypto.randomUUID() };
    try {
      const result = await post<Overview>('games/' + game, { ...values, requestId: retry.current.id });
      apply(result);
      retry.current = undefined;
    } catch (error) {
      notice(errorText(error));
      if (error instanceof PlayerError && error.status < 500) {
        retry.current = undefined;
        if (error.status === 409) await playerFetch<Overview>('games/' + game).then(apply).catch(() => {});
      }
    } finally {
      gate.current = false;
      setBusy(false);
    }
  }
  const action = (name: string, payload = {}) => {
    if (round) void send({ action: name, roundId: round.id, revision: round.revision, ...payload });
  };
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void send({ action: 'start', stake: Number(data.get('stake')), ...options(game, data, numbers) });
  }
  const toggleNumber = (number: number) => setNumbers(previous => previous.includes(number)
    ? previous.filter(item => item !== number) : previous.length < 10 ? [...previous, number] : previous);

  return <section className="player-card max-w-3xl">
    <h1 className="text-3xl font-bold">{gameNames[game]}</h1>
    <p>Account play · <strong data-testid="game-balance">{credits(player?.balance ?? 0)}</strong> available virtual credits</p>
    {overview?.activeGame && overview.activeGame !== game && <p>Finish your <Link className="text-amber-300 underline" to={'/' + overview.activeGame}>{gameNames[overview.activeGame]}</Link> round first.</p>}
    {!overview && <button className="player-secondary" onClick={() => void playerFetch<Overview>('games/' + game).then(apply).catch(error => notice(errorText(error)))}>Load game state</button>}
    {!active && <form className="player-form" onSubmit={submit}>
      <label>Stake<input name="stake" type="number" min="0.01" max="100000" step="0.01" required defaultValue="100" /></label>
      {game === 'crash' && <label>Automatic cashout target (optional)<input name="auto" type="number" min="1.01" max="100" step="0.01" /></label>}
      {game === 'dice' && <>{select('Direction', 'mode', ['Over', 'Under'])}<label>Target<input name="target" type="number" min="2" max="98" defaultValue="50" required /></label></>}
      {game === 'mines' && <label>Mines<input name="mines" type="number" min="1" max="24" defaultValue="3" required /></label>}
      {game === 'roulette' && <label>Bet spot<select name="spot">
        {spots.map(item => <option key={item}>{item}</option>)}
        {Array.from({ length: 37 }, (_, n) => <option key={n} value={'N_' + n}>Pocket {n}</option>)}
      </select></label>}
      {game === 'baccarat' && <>{select('Side', 'side', ['PLAYER', 'BANKER', 'TIE'])}{select('Pair side bet (+25%)', 'pair', ['NONE', 'PLAYER_PAIR', 'BANKER_PAIR'])}</>}
      {(game === 'plinko' || game === 'wheel') && select('Risk', 'risk', ['LOW', 'MEDIUM', 'HIGH'], 'MEDIUM')}
      {game === 'plinko' && select('Rows', 'rows', [8, 12, 16], 16)}
      {game === 'wheel' && select('Segments', 'count', [10, 20, 30], 20)}
      {game === 'keno' && <fieldset><legend>Select 1–10 Keno numbers</legend>
        <div className="grid grid-cols-5 gap-1 sm:grid-cols-8">
          {Array.from({length: 40}, (_, index) => index + 1).map(number =>
            <button type="button" key={number} className={numbers.includes(number) ? 'player-action' : 'player-secondary'}
              aria-pressed={numbers.includes(number)} onClick={() => toggleNumber(number)}>{number}</button>)}
        </div>
      </fieldset>}
      <button className="player-action" disabled={!overview || busy || Boolean(overview.activeGame) || (game === 'keno' && !numbers.length)}>Start round</button>
    </form>}
    {active && round && <section className="space-y-3" aria-label="Active round">
      {game === 'crash' && <><p className="text-4xl font-bold" aria-label="Current multiplier">{multiplier.toFixed(2)}×</p>
        <button className="player-action" disabled={busy || multiplier < 1.01} onClick={() => action('cashout')}>Cash out</button></>}
      {game === 'mines' && <>
        <div className="grid max-w-xs grid-cols-5 gap-1">
          {Array.from({ length: 25 }, (_, tile) => <button type="button" key={tile} className="player-secondary"
            aria-label={'Tile ' + (tile + 1)} disabled={busy || round.view.revealed?.includes(tile)} onClick={() => action('pick', { tile })}>
            {round.view.revealed?.includes(tile) ? '✓' : tile + 1}</button>)}
        </div>
        <button className="player-action" disabled={busy || !round.view.revealed?.length} onClick={() => action('cashout')}>Cash out</button>
      </>}
      {game === 'blackjack' && <>
        <p>Your hand {deckText(round.view.player)} · Dealer {deckText(round.view.dealer)} □</p>
        <div className="flex flex-wrap gap-2">
          {['hit', 'stand', 'double', 'insurance'].map(item => <button className="player-action capitalize" key={item}
            disabled={busy || (item === 'double' && round.view.player?.length !== 2) || (item === 'insurance' &&
              (round.view.dealer?.[0].rank !== 'A' || Boolean(round.view.insurance) || round.view.player?.length !== 2))}
            onClick={() => action(item)}>{item[0].toUpperCase() + item.slice(1)}</button>)}
        </div>
      </>}
      <button className="player-secondary" disabled={busy} onClick={() => {
        if (window.confirm('Leave this round and forfeit its reserved stake?')) action('leave');
      }}>Leave round</button>
    </section>}
    {round?.status === 'settled' && <p role="status" data-testid="round-result">
      {resultText(game, round.view)} · Wager {credits(round.stake)} · Returned {credits(round.payout)} credits
    </p>}
    <p role="status">{message}</p>
  </section>;
}
