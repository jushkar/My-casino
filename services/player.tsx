import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

interface Player { username: string; balance: number }
interface Session { player: Player | null; csrf: string }

export class PlayerError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function playerFetch<T>(path: string, data?: object, csrf?: string): Promise<T> {
  const response = await fetch('/api/player/' + path, {
    cache: 'no-store',
    ...(data ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf ?? '' },
      body: JSON.stringify(data) } : {}),
  });
  const body = await response.json();
  if (!response.ok) throw new PlayerError(body.error ?? 'Request failed.', response.status);
  return body;
}

interface PlayerState {
  player: Player | null | undefined;
  refresh: () => Promise<Session>;
  post: <T>(path: string, values: object) => Promise<T>;
  updateBalance: (balance: number) => void;
}

const PlayerContext = createContext<PlayerState | null>(null);

export function PlayerProvider({ children }: { children: ReactNode }) {
  const [player, setPlayer] = useState<Player | null>();
  const token = useRef('');
  const pending = useRef<Promise<Session>>();
  const refresh = useCallback(() => {
    if (!pending.current) {
      pending.current = playerFetch<Session>('session').then(session => {
        token.current = session.csrf;
        setPlayer(session.player);
        return session;
      }).finally(() => { pending.current = undefined; });
    }
    return pending.current;
  }, []);
  const post = useCallback(async <T,>(path: string, values: object): Promise<T> => {
    if (!token.current) await refresh();
    try {
      return await playerFetch<T>(path, values, token.current);
    } catch (error) {
      if (error instanceof PlayerError && error.status === 403 && error.message === 'Refresh the session and try again.') {
        await refresh();
        return playerFetch<T>(path, values, token.current);
      }
      if (error instanceof PlayerError && error.status === 401 && !['login', 'register'].includes(path)) {
        await refresh().catch(() => {});
      }
      throw error;
    }
  }, [refresh]);
  const updateBalance = useCallback((balance: number) => setPlayer(user => user ? { ...user, balance } : user), []);
  useEffect(() => {
    const reload = () => void refresh().catch(() => setPlayer(current => current === undefined ? null : current));
    reload();
    window.addEventListener('focus', reload);
    window.addEventListener('online', reload);
    return () => {
      window.removeEventListener('focus', reload);
      window.removeEventListener('online', reload);
    };
  }, [refresh]);

  return <PlayerContext.Provider value={{ player, refresh, post, updateBalance }}>{children}</PlayerContext.Provider>;
}

export function usePlayer() {
  const state = useContext(PlayerContext);
  if (!state) throw Error('PlayerProvider required');
  return state;
}

export function errorText(error: unknown): string {
  return error instanceof PlayerError ? error.message : 'Connection interrupted. Retry after reconnecting.';
}
