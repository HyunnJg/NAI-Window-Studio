const assert = require('node:assert/strict');
const { test } = require('node:test');
const { imageAnlasBalance } = require('../imageAnlas');
const { registerImageBalance } = require('../main/nai/authIpc');

const subscription = (fixed, purchased) => ({
  trainingStepsLeft: { fixedTrainingStepsLeft: fixed, purchasedTrainingSteps: purchased },
});

test('image Anlas sums both safe counters and preserves a real zero', () => {
  assert.equal(imageAnlasBalance(subscription(3, 4)), 7);
  assert.equal(imageAnlasBalance(subscription(0, 0)), 0);
  for (const value of [null, {}, subscription(-1, 2), subscription('2', 3),
    subscription(1, Number.MAX_SAFE_INTEGER), subscription(0, 0.5)]) {
    assert.throws(() => imageAnlasBalance(value));
  }
});

test('balance IPC returns only the total and checks trust, offline mode and token changes across awaits', async () => {
  let invoke;
  let trusted = false;
  let offline = false;
  let reads = 0;
  let requests = 0;
  let onRead;
  let onFetch;
  const store = { revision: 0, read: async () => { reads++; onRead?.(); return 'fixture'; } };
  registerImageBalance({ handle: (channel, fn) => {
    assert.equal(channel, 'nai-image-balance');
    invoke = fn;
  } }, store, () => offline, () => trusted, async (url, options) => {
    requests++;
    assert.equal(url, 'https://image.novelai.net/user/subscription');
    assert.deepEqual(options.headers, { Authorization: 'Bearer fixture' });
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    onFetch?.();
    return Response.json({ ...subscription(4, 5), account: 'private fixture' });
  });
  assert.equal((await invoke({})).code, 'UNTRUSTED_SENDER');
  trusted = true;
  offline = true;
  assert.equal((await invoke({})).code, 'OFFLINE');
  assert.equal(reads, 0);
  offline = false;
  onRead = () => { trusted = false; };
  assert.equal((await invoke({})).code, 'UNTRUSTED_SENDER');
  assert.equal(requests, 0);
  trusted = true;
  onRead = undefined;
  onFetch = () => { store.revision++; };
  assert.equal((await invoke({})).code, 'CANCELLED');
  onFetch = undefined;
  assert.deepEqual(await invoke({}), { ok: true, balance: 9 });
});

test('balance errors omit raw subscription fields and reject oversized responses', async () => {
  let invoke;
  let response;
  registerImageBalance({ handle: (_, fn) => { invoke = fn; } },
    { revision: 0, read: async () => 'fixture' }, () => false, () => true, async () => response);
  for (const [body, status, code] of [
    ['private error details', 401, 'BALANCE_ACCESS_DENIED'],
    ['private error details', 403, 'BALANCE_ACCESS_DENIED'],
    ['private error details', 429, 'HTTP_ERROR'],
    ['private error details', 500, 'HTTP_ERROR'],
    ['not JSON', 200, 'RESPONSE_FORMAT'],
    [JSON.stringify(subscription(2, null)), 200, 'RESPONSE_FORMAT'],
    [JSON.stringify({ ...subscription(2, 3), ignored: 'x'.repeat(65536) }), 200, 'RESPONSE_FORMAT'],
  ]) {
    response = new Response(body, { status });
    assert.deepEqual(await invoke({}), { ok: false, code });
  }
});

test('a denial received for a previous token does not prompt the user to replace their current token', async () => {
  let invoke;
  const store = { revision: 1, read: async () => 'fixture' };
  registerImageBalance({ handle: (_, fn) => { invoke = fn; } }, store,
    () => false, () => true, async () => {
      store.revision++;
      return new Response(null, { status: 401 });
    });
  assert.deepEqual(await invoke({}), { ok: false, code: 'CANCELLED' });
});

test('a denied balance opens token settings on demand and retry replaces the message with a real zero', async (t) => {
  const React = require('react');
  const { act, create } = require('react-test-renderer');
  const Balance = require('../renderer/componenets/ImageAnlasBalance').default;
  let opened = 0;
  let reply = { ok: false, code: 'BALANCE_ACCESS_DENIED' };
  let view;
  await act(async () => {
    view = create(React.createElement(Balance, {
      client: { balance: async () => reply },
      onOpenAuth: () => { opened++; },
    }));
  });
  t.after(() => act(() => view.unmount()));
  const refresh = () => act(async () => {
    await view.root.findByProps({ 'data-testid': 'image-balance-read' }).props.onClick();
  });
  const settings = () => view.root.findAllByType('button').filter(b => b.children.includes('API 토큰 설정 열기'));
  const message = () => view.root.findByProps({ role: 'status' }).children.join('');
  await refresh();
  assert.match(message(), /등록한 API 토큰을 확인/);
  assert.equal(opened, 0);
  act(() => settings()[0].props.onClick());
  assert.equal(opened, 1);
  reply = { ok: false, code: 'CANCELLED' };
  await refresh();
  assert.match(message(), /토큰 상태가 바뀌었습니다/);
  assert.equal(settings().length, 0);
  reply = { ok: false, code: 'NETWORK' };
  await refresh();
  assert.match(message(), /연결을 확인/);
  assert.equal(settings().length, 0);
  reply = { ok: true, balance: 0 };
  await refresh();
  assert.equal(message(), '조회한 잔액 0 Anlas');
  let settingsView;
  await act(async () => {
    settingsView = create(React.createElement(Balance, { client: { balance: async () => reply }, checkConnection: true }));
  });
  t.after(() => act(() => settingsView.unmount()));
  const receipt = () => settingsView.root.findByProps({ 'data-testid': 'nai-connection-result' }).children.join('');
  assert.match(receipt(), /성공/);
  for (const code of ['OFFLINE', 'TOKEN_MISSING', 'CANCELLED']) {
    reply = { ok: false, code };
    await refresh();
    assert.match(receipt(), /성공/);
  }
  reply = { ok: false, code: 'BALANCE_ACCESS_DENIED' };
  await refresh();
  assert.match(receipt(), /실패/);
});
