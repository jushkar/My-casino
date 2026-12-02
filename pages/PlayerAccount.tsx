import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { errorText, playerFetch, usePlayer } from '../services/player';

interface RouteTerms { route: string; revision: number; fee: number; minimum: number; maximum: number; unavailable: string | null }
interface RequestStatus { id: string; route: string; amount: number; fee: number; total: number; status: string }
interface Overview { routes: RouteTerms[]; requests: RequestStatus[] }

function RequestPanel() {
  const { post, updateBalance, refresh } = usePlayer();
  const [overview, setOverview] = useState<Overview>();
  const [selected, choose] = useState('');
  const [amount, setAmount] = useState('');
  const [message, notice] = useState('');
  const [busy, setBusy] = useState(false);
  const gate = useRef(false);
  const retry = useRef<{ signature: string; id: string }>();
  const load = async () => setOverview(await playerFetch<Overview>('requests'));
  useEffect(() => {
    void load().catch(error => notice(errorText(error)));
  }, []);
  const route = overview?.routes.find(item => item.route === selected);
  const value = Number(amount);
  const validAmount = route && Number.isInteger(value) && value > 0 && value >= route.minimum && value <= route.maximum;
  async function request(event: FormEvent) {
    event.preventDefault();
    if (!route || route.unavailable || !validAmount || gate.current) return;
    if (!window.confirm(`Reserve ${value} + ${route.fee} = ${value + route.fee} virtual credits for ${route.route}?`)) return;
    gate.current = true;
    setBusy(true);
    notice('');
    const details = { route: route.route, revision: route.revision, amount: value };
    const signature = JSON.stringify(details);
    if (retry.current?.signature !== signature) retry.current = { signature, id: crypto.randomUUID() };
    try {
      const result = await post<{ balance: number }>('requests', { ...details, requestId: retry.current.id });
      updateBalance(result.balance);
      retry.current = undefined;
      setAmount('');
      notice('Virtual request recorded.');
      await load().catch(() => notice('Virtual request recorded. Refresh to see the latest status.'));
    } catch (error) {
      notice(errorText(error));
    } finally {
      gate.current = false;
      setBusy(false);
    }
  }
  return <section id="virtual-requests" className="player-card">
    <h2 className="text-xl font-bold">Virtual withdrawal requests</h2>
    <p>Requests reserve nonredeemable credits. Approval finalizes the virtual debit. Rejection returns the reserve. No funds or payouts are sent.</p>
    <form onSubmit={request} className="player-form">
      <label>Network route<select aria-label="Network route" value={selected} onChange={e => choose(e.target.value)} required>
        <option value="">Choose a network route</option>
        {overview?.routes.map(item => <option key={item.route} value={item.route}>{item.route}{item.unavailable ? ' · unavailable' : ''}</option>)}
      </select></label>
      {route?.unavailable && <p role="status">{route.unavailable}</p>}
      {route && !route.unavailable && <p>Allowed amount: {route.minimum}–{route.maximum} credits</p>}
      <label>Withdrawal amount<input type="number" min="1" step="1" value={amount} onChange={e => setAmount(e.target.value)} required /></label>
      {route && validAmount && !route.unavailable && <p>Amount {value} + fee {route.fee} = <strong>{value + route.fee} total credits</strong></p>}
      <button className="player-action" disabled={busy || !route || Boolean(route.unavailable) || !validAmount}>Request virtual-credit withdrawal</button>
    </form>
    <button className="player-secondary" type="button" onClick={() => void Promise.all([load(), refresh()]).then(() => notice('Requests refreshed.')).catch(error => notice(errorText(error)))}>Refresh status and routes</button>
    <p role="status">{message}</p>
    {overview && (overview.requests.length ? <ul className="space-y-2" aria-label="My virtual requests">
      {overview.requests.map(item => <li key={item.id} className="rounded-lg bg-slate-900 p-3">
        <strong>{item.route} · {item.status}</strong><br />{item.amount} amount + {item.fee} fee = {item.total} credits
      </li>)}
    </ul> : <p>No virtual withdrawal requests yet.</p>)}
  </section>;
}

export default function PlayerAccount() {
  const { player, post, refresh } = usePlayer();
  const [registering, setRegistering] = useState(true);
  const [message, notice] = useState('');
  const [busy, setBusy] = useState(false);
  const gate = useRef(false);
  const attempt = useRef<{ username: string; bonus: string; id: string }>();

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (gate.current) return;
    const values = new FormData(event.currentTarget);
    const username = String(values.get('username')).trim();
    const password = String(values.get('password'));
    const bonus = String(values.get('bonus') ?? '').trim();
    if (attempt.current?.username !== username || attempt.current?.bonus !== bonus) {
      attempt.current = { username, bonus, id: crypto.randomUUID() };
    }
    gate.current = true;
    setBusy(true);
    notice('');
    try {
      await post(registering ? 'register' : 'login', registering
        ? { username, password, bonusCode: bonus, requestId: attempt.current.id }
        : { username, password });
      await refresh();
      notice('');
    } catch (error) {
      notice(errorText(error));
    } finally {
      gate.current = false;
      setBusy(false);
    }
  }
  if (player === undefined) return <p role="status">Loading player session…</p>;
  if (!player) return <section className="player-card max-w-xl">
    <h1 className="text-2xl font-bold">Player account</h1>
    <p>Save your virtual balance and game results across devices. Guest balances stay in the browser.</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={registering ? 'player-action' : 'player-secondary'} onClick={() => { setRegistering(true); notice(''); }}>Register</button>
      <button type="button" className={!registering ? 'player-action' : 'player-secondary'} onClick={() => { setRegistering(false); notice(''); }}>Sign in</button>
    </div>
    <form key={String(registering)} className="player-form" onSubmit={authenticate}>
      <label>Username<input name="username" required minLength={3} maxLength={32} autoComplete="username" /></label>
      <label>Password<input name="password" required type="password" minLength={registering ? 12 : 1} maxLength={256}
        autoComplete={registering ? 'new-password' : 'current-password'} /></label>
      {registering && <label>Signup bonus code (optional)<input name="bonus" maxLength={32} autoComplete="off" /></label>}
      <button className="player-action" disabled={busy}>{registering ? 'Create player account' : 'Sign in to play'}</button>
    </form>
    <p role="status">{message}</p>
  </section>;
  return <div className="space-y-4 max-w-3xl">
    <section className="player-card">
      <h1 className="text-2xl font-bold">{player.username}</h1>
      <p>Available balance <strong data-testid="player-balance">{player.balance.toLocaleString('en-US', { maximumFractionDigits: 2 })}</strong> virtual credits</p>
      <div className="flex flex-wrap gap-2">
        <Link to="/" className="player-action">Play in the lobby</Link>
        <button className="player-secondary" type="button" onClick={() => void post('logout', {}).then(refresh).catch(error => notice(errorText(error)))}>Sign out</button>
      </div>
      <p role="status">{message}</p>
    </section>
    <RequestPanel key={player.username} />
  </div>;
}
