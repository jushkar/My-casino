import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';
import { PLINKO_TABLE, plinkoOutcome } from '../../services/game-outcomes.ts';

const source = readFileSync(new URL('../../pages/Plinko.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function measureFrames(scenario, idleBeforeDrop = 0) {
  let now = 0, sequence = 0, calls = 0, clears = 0, balls = 0, stakes = 0;
  const scheduled = new Map();
  const effects = [];
  const state = [];
  const exports = {};
  const react = {
    useState(initial) {
      const index = state.push(initial) - 1;
      return [initial, value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
    },
    useRef: current => ({ current }),
    useEffect: effect => effects.push(effect),
  };
  const jsx = (type, props) => ({ type, props });
  const engine = {
    getState: () => ({ balance: 100000 }),
    getNextFloats: rows => Array(rows).fill(0.5),
    placeBet: (_game, bet) => { stakes++; return { betAmount: bet }; },
  };
  const modules = {
    react,
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: Symbol() },
    '../services/engine': { gameEngine: engine },
    '../services/sound': { sound: new Proxy({}, { get: () => () => {} }) },
    '../services/game-outcomes': { PLINKO_TABLE, plinkoOutcome },
    'lucide-react': new Proxy({}, { get: (_, prop) => prop }),
  };
  const ctx = new Proxy({
    clearRect: () => clears++,
    createRadialGradient: () => { balls++; return { addColorStop() {} }; },
  }, { get: (object, key) => object[key] ?? (() => {}) });
  const load = new Function('exports', 'require', 'requestAnimationFrame', 'cancelAnimationFrame', 'window', 'performance', 'setTimeout', 'clearTimeout', compiled);
  load(exports, name => modules[name], fn => { scheduled.set(++sequence, fn); return sequence; },
    id => scheduled.delete(id), { devicePixelRatio: 1 }, { now: () => now }, () => 1, () => {});
  const app = exports.Plinko();
  const nodes = [];
  const visit = child => {
    if (Array.isArray(child)) return child.forEach(visit);
    if (child?.props) { nodes.push(child); visit(child.props.children); }
  };
  visit(app);
  nodes.find(node => node.type === 'canvas').props.ref.current = { getContext: () => ctx };
  const cleanup = effects.map(effect => effect());
  const buttons = nodes.filter(node => node.type === 'button');
  const advance = frame => {
    now = frame * 1000 / 60;
    const snapshot = [...scheduled.values()];
    scheduled.clear();
    for (const callback of snapshot) { calls++; callback(now); }
  };
  for (let frame = 0; frame < idleBeforeDrop; frame++) advance(frame);
  if (scenario === 'single') {
    buttons.find(node => Array.isArray(node.props.children) &&
      node.props.children.join('').startsWith('Drop Ball (')).props.onClick();
  }
  if (scenario === 'burst') {
    buttons.find(node => Array.isArray(node.props.children) &&
      node.props.children.some(text => String(text).includes('Drop 5 Balls Burst'))).props.onClick();
  }
  for (let frame = idleBeforeDrop; frame < 360; frame++) advance(frame);
  const pending = scheduled.size;
  cleanup.forEach(fn => fn());
  assert.equal(scheduled.size, 0);
  assert.equal(state[3].length, stakes);
  assert.equal(stakes, { idle: 0, single: 1, burst: 5 }[scenario]);
  return { calls, clears, ballDraws: balls, stakes, pending };
}
test('Plinko rests after painting and wakes from idle for single and burst drops', () => {
  assert.deepEqual(measureFrames('idle'), { calls: 1, clears: 1, ballDraws: 0, stakes: 0, pending: 0 });
  for (const [scenario, expectedStakes] of [['single', 1], ['burst', 5]]) {
    const active = measureFrames(scenario);
    const resumed = measureFrames(scenario, 60);
    assert.equal(active.ballDraws, 88 * expectedStakes);
    assert.equal(resumed.ballDraws, active.ballDraws);
    assert.equal(resumed.stakes, expectedStakes);
    assert.equal(active.pending, 0);
    assert.equal(resumed.pending, 0);
    assert.ok(active.calls < 150 && resumed.calls < 150);
  }
});
