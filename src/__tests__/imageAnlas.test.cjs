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
    ['private error details', 401, 'HTTP_ERROR'],
    ['not JSON', 200, 'RESPONSE_FORMAT'],
    [JSON.stringify(subscription(2, null)), 200, 'RESPONSE_FORMAT'],
    [JSON.stringify({ ...subscription(2, 3), ignored: 'x'.repeat(65536) }), 200, 'RESPONSE_FORMAT'],
  ]) {
    response = new Response(body, { status });
    assert.deepEqual(await invoke({}), { ok: false, code });
  }
});
