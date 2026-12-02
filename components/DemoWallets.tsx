import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { usePlayer } from '../services/player';

interface DemoRoute {
  route: string;
  asset: string;
  networkLabel: string;
  identifier: string;
}

export function DemoWallets({ onNavigate }: { onNavigate?: () => void } = {}) {
  const { player } = usePlayer();
  const [routes, setRoutes] = useState<DemoRoute[]>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/wallets', { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('Wallets unavailable');
        const result = await response.json();
        setRoutes(result.routes);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, []);

  return (
    <section aria-label="Demo wallet identifiers" className="rounded-2xl border border-white/10 bg-[#111b2d] p-4 sm:p-6">
      <h2 className="text-lg font-bold text-white">Demo wallet identifiers</h2>
      <p className="mt-1 text-sm text-slate-300">Virtual credits only. Demo identifiers cannot receive funds.</p>
      <div className="mt-3 flex flex-wrap gap-2" aria-label="Virtual credit options">
        <button type="button" disabled className="rounded-lg border border-white/15 px-3 py-2 text-slate-400">Deposit disabled</button>
        <Link to="/account" onClick={onNavigate} className="player-secondary">
          {player ? 'Request virtual-credit withdrawal' : 'Sign in to request virtual-credit withdrawal'}
        </Link>
      </div>
      {failed ? <p role="status" className="mt-3 text-sm text-slate-300">Demo identifiers are temporarily unavailable.</p>
        : !routes ? <p role="status" className="mt-3 text-sm text-slate-300">Loading demo identifiers…</p>
        : !routes.length ? <p className="mt-3 text-sm text-slate-300">No demo routes are enabled yet.</p>
        : <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {routes.map(({ route, asset, networkLabel, identifier }) => (
            <li key={route} className="min-w-0 rounded-xl bg-[#0a1220] p-3">
              <span className="block text-sm font-semibold text-slate-200">{asset} · {networkLabel}</span>
              <code className="mt-1 block break-all text-sm text-amber-300">{identifier}</code>
            </li>
          ))}
        </ul>}
    </section>
  );
}
