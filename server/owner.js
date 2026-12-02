const byId = id => document.getElementById(id);
const forms = ['login', 'setup', 'enroll', 'wallet'].map(byId);
const [login, setup, enroll, wallet] = forms;
const route = byId('route');
const history = byId('history');
const older = byId('older');
const message = byId('message');
const activity = byId('activity');
let csrf;
let enrollment;
let bootstrap;
let routes = [];
let next;
let attempt;
let busy = false;

async function get(path) {
  const response = await fetch(path, { cache: 'no-store' });
  return read(response);
}

async function read(response) {
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status, received: true });
  return data;
}

async function post(path, values) {
  return read(await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
    body: JSON.stringify(values),
  }));
}

function run(action) {
  return async event => {
    event?.preventDefault();
    if (busy) return;
    busy = true;
    message.textContent = '';
    activity.hidden = false;
    const controls = [...document.querySelectorAll('button, select, input')].filter(control => !control.disabled);
    const values = event?.type === 'submit' ? Object.fromEntries(new FormData(event.currentTarget)) : null;
    for (const control of controls) control.disabled = true;
    try {
      await action(values);
    } catch (error) {
      if (error.status === 401 && !byId('panel').hidden) {
        await showSession().catch(() => {});
      }
      message.textContent = error.received ? error.message : 'Connection interrupted. Retry when the server is available.';
    } finally {
      for (const control of controls) control.disabled = false;
      activity.hidden = true;
      busy = false;
    }
  };
}

async function showSession() {
  const session = await get('/api/owner/session');
  csrf = session.csrf;
  login.hidden = Boolean(session.username || session.setupAvailable);
  setup.hidden = !session.setupAvailable;
  enroll.hidden = true;
  byId('panel').hidden = !session.username;
  byId('logout').hidden = !session.username;
  byId('title').textContent = session.username ? 'Demo wallet settings' : session.setupAvailable ? 'First-owner setup' : 'Owner sign-in';
  if (session.username) {
    await loadRoutes();
  } else {
    wallet.reset();
    route.replaceChildren();
    history.replaceChildren();
    older.hidden = true;
    attempt = null;
    routes = [];
  }
}

async function loadRoutes(draft) {
  const selected = route.value;
  ({ routes } = await get('/api/owner/wallets'));
  route.replaceChildren(...routes.map(row => new Option(row.asset + ' / ' + row.networkLabel, row.route)));
  if (routes.some(row => row.route === selected)) route.value = selected;
  await showWallet(draft);
}

const formatAmount = value => Number(value).toLocaleString();
const field = name => wallet.elements.namedItem(name);

function renderReview() {
  const row = routes.find(item => item.route === route.value);
  if (!row) return;
  byId('review-route').textContent = row.asset + ' / ' + row.networkLabel;
  byId('wallet-selected').textContent = byId('review-route').textContent;
  byId('wallet-current').textContent = row.identifier ?? 'No identifier';
  byId('review-old').textContent = row.identifier ?? 'No identifier';
  byId('review-old-status').textContent = row.status;
  byId('review-new').textContent = field('identifier').value.trim() || 'No identifier';
  byId('review-new-status').textContent = field('status').value;
  const sample = byId('sample').valueAsNumber;
  const fee = field('fee').valueAsNumber;
  const minimum = field('minimum').valueAsNumber;
  const maximum = field('maximum').valueAsNumber;
  const preview = byId('fee-preview');
  if (!Number.isFinite(sample)) {
    preview.textContent = 'Enter a sample amount to preview the flat demo fee.';
  } else if (![sample, fee, minimum, maximum].every(value => Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000)
      || minimum > maximum) {
    preview.textContent = 'Use whole virtual credits and set the maximum at or above the minimum.';
  } else {
    const withinLimits = sample >= minimum && sample <= maximum;
    preview.textContent = 'Flat demo fee ' + formatAmount(fee) + ' credits. ' +
      (!withinLimits ? 'Sample is outside the limits.' : formatAmount(sample + fee) + ' total reserved credits.');
  }
}

async function showWallet(draft) {
  const row = routes.find(row => row.route === route.value);
  wallet.hidden = !row;
  if (!row) {
    message.textContent = 'No wallet routes are available. Reload the route to try again.';
    return;
  }
  for (const name of ['identifier', 'status', 'fee', 'minimum', 'maximum']) {
    wallet.elements.namedItem(name).value = row[name] ?? '';
  }
  field('demoDeposit').checked = Boolean(row.demoDeposit);
  field('demoWithdrawal').checked = Boolean(row.demoWithdrawal);
  byId('sample').value = '';
  wallet.elements.reason.value = '';
  wallet.elements.code.value = '';
  if (draft?.route === row.route) {
    for (const [name, value] of Object.entries(draft.changes)) {
      const input = field(name);
      if (typeof value === 'boolean') input.checked = value;
      else input.value = value;
    }
    field('reason').value = draft.reason;
  }
  attempt = null;
  history.replaceChildren();
  next = null;
  older.hidden = true;
  renderReview();
  await loadHistory();
}

async function loadHistory() {
  const result = await get('/api/owner/wallets/' + route.value + '/history' + (next ? '?before=' + next : ''));
  next = result.next;
  older.hidden = !next;
  if (!result.versions.length) {
    const empty = document.createElement('li');
    empty.textContent = 'No changes yet.';
    history.append(empty);
  }
  for (const item of result.versions) {
    const li = document.createElement('li');
    const heading = document.createElement('strong');
    const actionLabels = { seed: 'Initial identifier', add: 'Added identifier', replace: 'Replaced identifier',
      enabled: 'Enabled route', disabled: 'Disabled route', archived: 'Archived route', settings: 'Updated demo settings' };
    heading.textContent = 'Version ' + item.revision + ' · ' + item.action.split(',').map(action => actionLabels[action]).join(' · ');
    const identifiers = document.createElement('p');
    identifiers.textContent = (item.previousIdentifier ?? 'No identifier') + ' → ' + (item.identifier ?? 'No identifier') + ' · ' + item.status;
    const summary = document.createElement('p');
    summary.textContent = item.actor + ' · ' + new Date(item.changed_at).toLocaleString() + ' · ' + item.reason;
    const limits = document.createElement('p');
    limits.textContent = 'Fee ' + item.fee + ' · Minimum ' + item.minimum + ' · Maximum ' + item.maximum;
    const flags = document.createElement('p');
    flags.textContent = 'Demo deposit ' + (item.demoDeposit ? 'on' : 'off') + ' · Demo withdrawal ' + (item.demoWithdrawal ? 'on' : 'off');
    li.append(heading, identifiers, summary, limits, flags);
    history.append(li);
  }
}

setup.addEventListener('submit', run(async values => {
  const result = await post('/api/owner/setup/start', values);
  enrollment = result.enrollment;
  bootstrap = values.bootstrap;
  byId('key').textContent = result.secret;
  setup.reset();
  setup.hidden = true;
  enroll.hidden = false;
}));
enroll.addEventListener('submit', run(async values => {
  await post('/api/owner/setup/finish', { ...values, bootstrap, enrollment });
  bootstrap = enrollment = null;
  byId('key').textContent = '';
  enroll.reset();
  await showSession();
}));
login.addEventListener('submit', run(async values => {
  await post('/api/owner/login', values);
  login.reset();
  await showSession();
}));
byId('logout').addEventListener('click', run(async () => {
  await post('/api/owner/logout', {});
  await showSession();
}));
route.addEventListener('change', run(showWallet));
wallet.addEventListener('input', renderReview);
byId('edit-identifier').addEventListener('click', () => {
  field('identifier').focus();
  field('identifier').select();
});
wallet.addEventListener('invalid', event => {
  if (event.target === field('identifier')) {
    message.textContent = 'Use the DEMO_ format shown beside the identifier.';
  }
  if (event.target === field('code')) {
    message.textContent = 'Enter the current six-digit authenticator code.';
  }
}, true);
byId('refresh').addEventListener('click', run(async () => {
  const row = routes.find(item => item.route === route.value);
  const draft = row ? { route: row.route, changes: {}, reason: field('reason').value } : null;
  if (draft) {
    for (const name of ['identifier', 'status', 'fee', 'minimum', 'maximum', 'demoDeposit', 'demoWithdrawal']) {
      const current = name.startsWith('demo') ? Boolean(row[name]) : String(row[name] ?? '');
      const value = typeof current === 'boolean' ? field(name).checked : field(name).value;
      if (value !== current) draft.changes[name] = value;
    }
  }
  csrf = (await get('/api/owner/session')).csrf;
  await loadRoutes(draft);
  if (draft) message.textContent = 'Current revision loaded. Review your retained edits and enter a fresh code.';
}));
older.addEventListener('click', run(loadHistory));
wallet.addEventListener('submit', run(async values => {
  const row = routes.find(row => row.route === route.value);
  if (!row) return;
  const data = {
    revision: row.revision,
    identifier: values.identifier.trim() || null,
    status: values.status,
    fee: Number(values.fee),
    minimum: Number(values.minimum),
    maximum: Number(values.maximum),
    demoDeposit: values.demoDeposit === 'on',
    demoWithdrawal: values.demoWithdrawal === 'on',
    reason: values.reason.trim(),
  };
  const signature = JSON.stringify([row.route, data]);
  if (attempt?.signature !== signature) {
    const before = (row.identifier ?? 'No identifier') + ' (' + row.status + ')';
    const after = (data.identifier ?? 'No identifier') + ' (' + data.status + ')';
    if (!window.confirm('Save demo settings for ' + row.asset + ' / ' + row.networkLabel + '?\n' + before + ' → ' + after)) return;
    attempt = { signature, id: crypto.randomUUID() };
  }
  const result = await post('/api/owner/wallets/' + route.value, { ...data, requestId: attempt.id, code: values.code });
  const saved = 'Saved version ' + result.revision + '.';
  message.textContent = saved;
  try {
    await loadRoutes();
  } catch {
    message.textContent = saved + ' Reload route to refresh the settings and history.';
  }
}));

void run(showSession)();
