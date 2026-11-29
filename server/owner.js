const byId = id => document.getElementById(id);
const forms = ['login', 'setup', 'enroll', 'wallet'].map(byId);
const [login, setup, enroll, wallet] = forms;
const route = byId('route');
const history = byId('history');
const older = byId('older');
const message = byId('message');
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
  if (session.username) await loadRoutes();
}

async function loadRoutes() {
  const selected = route.value;
  ({ routes } = await get('/api/owner/wallets'));
  route.replaceChildren(...routes.map(row => new Option(row.asset + ' / ' + row.networkLabel, row.route)));
  if (routes.some(row => row.route === selected)) route.value = selected;
  await showWallet();
}

async function showWallet() {
  const row = routes.find(row => row.route === route.value);
  for (const name of ['identifier', 'status', 'fee', 'minimum', 'maximum']) {
    wallet.elements.namedItem(name).value = row[name] ?? '';
  }
  wallet.elements.reason.value = '';
  wallet.elements.code.value = '';
  attempt = null;
  history.replaceChildren();
  next = null;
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
    heading.textContent = 'Version ' + item.revision + ' · ' + item.status + ' · ' + (item.identifier ?? 'No identifier');
    const summary = document.createElement('p');
    summary.textContent = item.actor + ' · ' + new Date(item.changed_at).toLocaleString() + ' · ' + item.reason;
    const limits = document.createElement('p');
    limits.textContent = 'Fee ' + item.fee + ' · Minimum ' + item.minimum + ' · Maximum ' + item.maximum;
    li.append(heading, summary, limits);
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
  wallet.reset();
  route.replaceChildren();
  history.replaceChildren();
  attempt = null;
  routes = [];
  await showSession();
}));
route.addEventListener('change', run(showWallet));
byId('refresh').addEventListener('click', run(async () => {
  csrf = (await get('/api/owner/session')).csrf;
  await loadRoutes();
}));
older.addEventListener('click', run(loadHistory));
wallet.addEventListener('submit', run(async values => {
  const row = routes.find(row => row.route === route.value);
  const data = {
    revision: row.revision,
    identifier: values.identifier.trim() || null,
    status: values.status,
    fee: Number(values.fee),
    minimum: Number(values.minimum),
    maximum: Number(values.maximum),
    reason: values.reason.trim(),
  };
  const signature = JSON.stringify([row.route, data]);
  if (attempt?.signature !== signature) attempt = { signature, id: crypto.randomUUID() };
  const result = await post('/api/owner/wallets/' + route.value, { ...data, requestId: attempt.id, code: values.code });
  await loadRoutes();
  message.textContent = 'Saved version ' + result.revision + '.';
}));

void run(showSession)();
