(() => {
  function element(tag, content) {
    const node = document.createElement(tag);
    if (content !== undefined) node.textContent = content;
    return node;
  }

  function input(form, label, name, options = {}) {
    const wrapper = element('label', label);
    const control = Object.assign(element('input'), { name, required: true, ...options });
    wrapper.append(control);
    form.append(wrapper);
  }

  async function loadCodes() {
    const { codes } = await get('/api/owner/signup-codes');
    const list = byId('codes-list');
    list.replaceChildren();
    if (!codes.length) list.append(element('li', 'No signup bonus codes.'));
    for (const code of codes) {
      const item = element('li');
      const status = code.disabled_at ? 'Disabled' : code.expires_at <= Date.now() ? 'Expired' : 'Active';
      item.append(element('p', `${code.code} · ${code.credits} credits · ${code.redeemed}/${code.cap} · ${status} · Expires ${new Date(code.expires_at).toLocaleString()}`));
      if (!code.disabled_at) {
        const form = element('form');
        input(form, 'Fresh authenticator code', 'mfa', { inputMode: 'numeric', pattern: '[0-9]{6}' });
        form.append(element('button', 'Disable ' + code.code));
        form.addEventListener('submit', run(async ({ mfa }) => {
          await post('/api/owner/signup-codes/' + encodeURIComponent(code.code) + '/disable', { mfa });
          await loadCodes();
          message.textContent = 'Bonus code disabled.';
        }));
        item.append(form);
      }
      list.append(item);
    }
  }

  async function loadRequests() {
    const { requests } = await get('/api/owner/withdrawal-requests');
    const list = byId('requests-list');
    list.replaceChildren();
    if (!requests.length) list.append(element('li', 'No virtual withdrawal requests.'));
    for (const item of requests) {
      const entry = element('li');
      entry.append(element('strong', `${item.username} · ${item.route} · ${item.status}`));
      entry.append(element('p', `${item.amount} amount + ${item.fee} fee = ${item.total} credits · Revision ${item.revision} · ${new Date(item.createdAt).toLocaleString()}`));
      if (item.status === 'pending') {
        const form = element('form');
        const label = element('label', 'Decision');
        const choice = Object.assign(element('select'), { name: 'status', required: true });
        choice.setAttribute('aria-label', 'Decision');
        choice.append(new Option('Choose a decision', ''), new Option('Approve', 'approved'), new Option('Reject', 'rejected'));
        label.append(choice);
        form.append(label);
        input(form, 'Reason', 'reason', { maxLength: 240 });
        input(form, 'Fresh authenticator code', 'mfa', { inputMode: 'numeric', pattern: '[0-9]{6}' });
        form.append(element('button', 'Save decision'));
        form.addEventListener('submit', run(async values => {
          await post('/api/owner/withdrawal-requests/' + item.id, values);
          await loadRequests();
          message.textContent = 'Virtual request ' + values.status + '.';
        }));
        entry.append(form);
      } else {
        entry.append(element('p', `${item.actor} · ${item.reason} · ${new Date(item.decidedAt).toLocaleString()}`));
      }
      list.append(entry);
    }
  }

  byId('load-requests').addEventListener('click', run(loadRequests));
  byId('load-codes').addEventListener('click', run(loadCodes));
  const bonus = byId('bonus-form');
  bonus.addEventListener('submit', run(async values => {
    await post('/api/owner/signup-codes', {
      code: values.code.trim().toUpperCase(), amount: Number(values.amount),
      expiry: new Date(values.expiry).getTime(), cap: Number(values.cap), mfa: values.mfa,
    });
    bonus.reset();
    await loadCodes();
    message.textContent = 'Signup bonus code created.';
  }));
})();
