import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const script = await readFile(new URL('./owner.js', import.meta.url), 'utf8');

async function panel({ loseResponse = false, failRefresh = false }) {
  const elements = new Map();
  class Element {
    listeners = new Map();
    value = '';
    hidden = true;
    textContent = '';
    append() {}
    reset() {}
    replaceChildren(...children) { this.value = children[0]?.value ?? ''; }
    addEventListener(event, handler) { this.listeners.set(event, handler); }
  }
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, new Element());
      return elements.get(id);
    },
    createElement: () => new Element(),
    querySelectorAll: () => [],
  };
  const form = document.getElementById('wallet');
  const fields = new Map();
  const field = name => {
    if (!fields.has(name)) fields.set(name, new Element());
    return fields.get(name);
  };
  form.elements = { namedItem: field, reason: field('reason'), code: field('code') };
  const submissions = [];
  const accepted = new Set();
  const row = {
    route: 'USDT/bsc', asset: 'USDT', networkLabel: 'BSC',
    revision: 0, identifier: 'DEMO_USDT_BSC', status: 'enabled', fee: 0, minimum: 0, maximum: 10,
  };
  const data = {
    identifier: 'DEMO_UPDATED', status: 'enabled', fee: '0', minimum: '0',
    maximum: '10', reason: 'Test change', code: '123456',
  };
  let confirms = 0;
  const fetch = async (path, options) => {
    let payload;
    if (path === '/api/owner/session') {
      payload = { csrf: 'fake-csrf', username: 'test-owner' };
    } else if (path === '/api/owner/wallets') {
      if (failRefresh && accepted.size) throw new Error('refresh interrupted');
      payload = { routes: [{ ...row }] };
    } else if (path.endsWith('/history')) {
      payload = { versions: [], next: null };
    } else {
      const request = JSON.parse(options.body);
      submissions.push(request.requestId);
      const duplicate = accepted.has(request.requestId);
      if (!duplicate) {
        accepted.add(request.requestId);
        row.revision++;
        row.identifier = request.identifier;
      }
      if (loseResponse && !duplicate) throw new Error('save response interrupted');
      payload = { revision: row.revision, duplicate };
    }
    return { ok: true, json: async () => payload };
  };
  runInNewContext(script, {
    document, fetch, crypto: { randomUUID },
    window: { confirm: () => (++confirms > 0) },
    Option: class { constructor(_label, value) { this.value = value; } },
    FormData: class { *[Symbol.iterator]() { yield* Object.entries(data); } },
  });
  await setImmediate();
  return {
    submit: () => form.listeners.get('submit')({ type: 'submit', currentTarget: form, preventDefault() {} }),
    message: () => document.getElementById('message').textContent,
    submissions, accepted, confirms: () => confirms,
  };
}

test('a committed wallet save stays acknowledged when refresh fails', async () => {
  const view = await panel({ failRefresh: true });
  await view.submit();
  assert.equal(view.accepted.size, 1);
  assert.equal(view.message(), 'Saved version 1. Reload route to refresh the settings and history.');
});

test('retry after losing the save response keeps the same request ID', async () => {
  const view = await panel({ loseResponse: true });
  await view.submit();
  assert.match(view.message(), /Connection interrupted/);
  await view.submit();
  assert.equal(view.submissions.length, 2);
  assert.equal(view.submissions[0], view.submissions[1]);
  assert.equal(view.confirms(), 1);
  assert.equal(view.accepted.size, 1);
  assert.equal(view.message(), 'Saved version 1.');
});
