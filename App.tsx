import React, { useEffect } from 'react';
import { HashRouter, Link, Navigate, Routes, Route, useLocation } from 'react-router-dom';
import { Layout } from './components/Layout';
import Lobby from './pages/Lobby';
import Crash from './pages/Crash';
import { Dice } from './pages/Dice';
import { Roulette } from './pages/Roulette';
import { Mines } from './pages/Mines';
import { Plinko } from './pages/Plinko';
import { Blackjack } from './pages/Blackjack';
import { Fairness } from './pages/Fairness';
import { Wheel } from './pages/Wheel';
import { Baccarat } from './pages/Baccarat';
import { Keno } from './pages/Keno';
import { Statistics } from './pages/Statistics';
import PlayerAccount from './pages/PlayerAccount';
import AccountGame, { type AccountGameId } from './pages/AccountGame';
import { PlayerProvider, usePlayer } from './services/player';
import { engine } from './services/engine';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
  }, [pathname]);
  return null;
}

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: any, errorInfo: any) {
    console.error('Uncaught error:', error, errorInfo);
  }

  handleHardReset = () => {
    engine.hardReset();
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex flex-col items-center justify-center min-h-screen bg-[#070b14] text-white p-6 text-center font-sans">
          <h1 className="text-3xl font-extrabold text-[#fbbf24] mb-2">Session Reset Required</h1>
          <p className="text-[#94a3b8] mb-6 max-w-md text-sm">
            Local session storage encountered an error. Reset the local virtual credit session to continue. VIRTUAL CREDITS ONLY — NO MONETARY VALUE — NO REAL DEPOSITS OR PAYOUTS. Credits are nontransferable and nonredeemable.
          </p>
          <button
            type="button"
            onClick={this.handleHardReset}
            className="px-6 py-3 bg-[#f59e0b] hover:bg-[#fbbf24] text-[#070b14] rounded-xl font-extrabold text-sm shadow-lg"
          >
            Reset virtual credit session
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}

function GameEntry({ game, guest }: { game: AccountGameId; guest: React.ReactNode }) {
  const { player } = usePlayer();
  if (player === undefined) return <Layout><p role="status">Loading game session…</p></Layout>;
  if (player) return <Layout><AccountGame key={player.username + ':' + game} game={game} /></Layout>;
  return <>{guest}</>;
}

function StatisticsEntry() {
  const { player } = usePlayer();
  return <Layout>{player ? <PlayerAccount /> : <Statistics />}</Layout>;
}

const App: React.FC = () => {
  return (
    <ErrorBoundary>
      <PlayerProvider>
      <HashRouter>
        <ScrollToTop />
        <Routes>
          <Route path="/" element={<Lobby />} />
          <Route path="/crash" element={<GameEntry game="crash" guest={<Crash />} />} />
          <Route path="/dice" element={<GameEntry game="dice" guest={<Layout><Dice /></Layout>} />} />
          <Route path="/roulette" element={<GameEntry game="roulette" guest={<Layout><Roulette /></Layout>} />} />

          <Route path="/mines" element={<GameEntry game="mines" guest={<Layout><Mines /></Layout>} />} />
          <Route path="/plinko" element={<GameEntry game="plinko" guest={<Layout><Plinko /></Layout>} />} />
          <Route path="/blackjack" element={<GameEntry game="blackjack" guest={<Layout><Blackjack /></Layout>} />} />

          <Route path="/fairness" element={<Layout><Fairness /></Layout>} />

          <Route path="/wheel" element={<GameEntry game="wheel" guest={<Layout><Wheel /></Layout>} />} />
          <Route path="/baccarat" element={<GameEntry game="baccarat" guest={<Layout><Baccarat /></Layout>} />} />
          <Route path="/keno" element={<GameEntry game="keno" guest={<Layout><Keno /></Layout>} />} />
          <Route path="/transactions" element={<Navigate to="/statistics" replace />} />
          <Route path="/statistics" element={<StatisticsEntry />} />
          <Route path="/account" element={<Layout><PlayerAccount /></Layout>} />
          <Route path="*" element={<Layout>
            <section className="mx-auto max-w-lg p-6 text-center">
              <h1 className="mb-4 text-2xl font-bold">Page unavailable</h1>
              <Link to="/" className="font-semibold text-amber-300 underline">Return to the lobby</Link>
            </section>
          </Layout>} />
        </Routes>
      </HashRouter>
      </PlayerProvider>
    </ErrorBoundary>
  );
};

export default App;