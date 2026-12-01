const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const JSZip = require('jszip');
const { fixture } = require('./fixtures/nai/metadataPNG.cjs');
const { registerDirectorTools } = require('../main/nai/directorToolsIpc');

const input = fixture(
  { Comment: { prompt: 'private fixture only' } },
  { width: 64, height: 96 },
).bytes;
async function archive(count) {
  const zip = new JSZip();
  const images = Array.from(
    { length: count },
    (_, i) => fixture({}, { width: 64 + i, height: 64 }).bytes,
  );
  for (const [i, png] of images.entries())
    zip.file('image_' + i + '.png', png, {
      compression: i % 2 ? 'STORE' : 'DEFLATE',
    });
  return {
    images,
    bytes: await zip.generateAsync({ type: 'nodebuffer', streamFiles: true }),
  };
}
function client(request, mode = {}) {
  const handlers = new Map();
  const owner = { sender: {}, senderFrame: {} };
  const store = {
    revision: 0,
    read: async () => {
      await mode.onRead?.();
      return 'synthetic-fixture-token';
    },
  };
  registerDirectorTools(
    {
      handle: (name, fn) => {
        handlers.set(name, fn);
      },
    },
    store,
    () => !!mode.offline,
    () => mode.trusted !== false,
    request,
  );
  return {
    transform: (input, event = owner) =>
      handlers.get('nai-director-transform')(event, input),
    cancel: (id, event = owner) =>
      handlers.get('nai-director-cancel')(event, id),
    owner,
    store,
  };
}

test('six tools POST one metadata-stripped image; guided parameters and all background outputs survive', async () => {
  for (const tool of [
    'colorize',
    'emotion',
    'bg-removal',
    'lineart',
    'sketch',
    'declutter',
  ]) {
    const result = await archive(tool === 'bg-removal' ? 3 : 1);
    let calls = 0;
    const { transform } = client(async (url, options) => {
      calls++;
      assert.equal(url, 'https://image.novelai.net/ai/augment-image');
      assert.equal(
        options.headers.Authorization,
        'Bearer synthetic-fixture-token',
      );
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'error');
      assert.equal(options.credentials, 'omit');
      const body = JSON.parse(options.body);
      assert.equal(body.req_type, tool);
      assert.equal(body.width, 64);
      assert.equal(body.height, 96);
      assert.ok(
        !Buffer.from(body.image, 'base64').includes(
          Buffer.from('private fixture only'),
        ),
      );
      if (tool === 'emotion' || tool === 'colorize') {
        assert.equal(body.defry, 2);
        assert.equal(
          body.prompt,
          tool === 'emotion' ? 'happy;;light blue' : 'light blue',
        );
      } else {
        assert.equal('prompt' in body, false);
        assert.equal('defry' in body, false);
      }
      return new Response(result.bytes, {
        status: 201,
        headers: { 'Content-Type': 'application/zip' },
      });
    });
    const output = await transform({
      tool,
      image: input,
      prompt: 'light blue',
      emotion: 'happy',
      defry: 2,
    });
    assert.equal(calls, 1);
    assert.equal(output.ok, true);
    assert.deepEqual(
      output.images.map((p) => Buffer.from(p)),
      result.images.map((p) => Buffer.from(p)),
    );
  }
});

test('offline, invalid options and untrusted frames do not send; a changed token discards a late result', async () => {
  let calls = 0;
  let reads = 0;
  const mode = {
    offline: true,
    onRead: () => {
      reads++;
    },
  };
  const image = { tool: 'lineart', image: input };
  const { transform, store } = client(async () => {
    calls++;
    store.revision++;
    return new Response(null, { status: 401 });
  }, mode);
  assert.deepEqual(await transform(image), { ok: false, code: 'OFFLINE' });
  assert.equal(reads, 0);
  mode.offline = false;
  mode.trusted = false;
  assert.deepEqual(await transform(image), {
    ok: false,
    code: 'UNTRUSTED_SENDER',
  });
  mode.trusted = true;
  for (const invalid of [
    { tool: 'unknown' },
    { image: new Uint8Array([1]) },
    { tool: 'emotion', emotion: 'bad' },
    { defry: 6 },
    { requestId: '' },
    { requestId: 1 },
    { requestId: 'not-a-uuid' },
  ])
    assert.deepEqual(await transform({ ...image, ...invalid }), {
      ok: false,
      code: 'INVALID_INPUT',
    });
  assert.equal(calls, 0);
  assert.equal(reads, 0);
  assert.deepEqual(await transform(image), { ok: false, code: 'CANCELLED' });
  assert.equal(calls, 1);
});

test('HTTP failures return actionable codes without a retry or raw server response', async () => {
  for (const [status, code] of [
    [400, 'DIRECTOR_INVALID_REQUEST'],
    [422, 'DIRECTOR_INVALID_REQUEST'],
    [401, 'DIRECTOR_ACCESS_DENIED'],
    [403, 'DIRECTOR_ACCESS_DENIED'],
    [402, 'DIRECTOR_PAYMENT_REQUIRED'],
    [429, 'DIRECTOR_RATE_LIMITED'],
    [500, 'DIRECTOR_SERVICE_ERROR'],
    [503, 'DIRECTOR_SERVICE_ERROR'],
    [404, 'HTTP_ERROR'],
  ]) {
    let calls = 0;
    const { transform } = client(async () => {
      calls++;
      return new Response('private response fixture', { status });
    });
    assert.deepEqual(await transform({ tool: 'sketch', image: input }), {
      ok: false,
      code,
    });
    assert.equal(calls, 1);
  }
});

test('a second in-flight request is rejected and an unexpected result count is not accepted', async () => {
  let release;
  let started;
  const ready = new Promise((r) => {
    started = r;
  });
  const { transform } = client(async () => {
    started();
    await new Promise((r) => {
      release = r;
    });
    return new Response((await archive(2)).bytes);
  });
  const image = { tool: 'sketch', image: input };
  const pending = transform(image);
  await ready;
  assert.deepEqual(await transform(image), { ok: false, code: 'BUSY' });
  release();
  assert.deepEqual(await pending, {
    ok: false,
    code: 'INVALID_IMAGE_RESPONSE',
  });
});

test('cancelling during image preparation or token read prevents submission', async () => {
  let reads = 0;
  let sends = 0;
  const readStarted = Promise.withResolvers();
  const finishRead = Promise.withResolvers();
  const { transform, cancel } = client(
    async () => {
      sends++;
    },
    {
      onRead: async () => {
        reads++;
        readStarted.resolve();
        await finishRead.promise;
      },
    },
  );
  const first = { tool: 'sketch', image: input, requestId: randomUUID() };
  const preparing = transform(first);
  assert.equal(cancel(first.requestId), true);
  assert.deepEqual(await preparing, { ok: false, code: 'CANCELLED' });
  assert.equal(reads, 0);

  const next = { ...first, requestId: randomUUID() };
  const waiting = transform(next);
  await readStarted.promise;
  assert.equal(cancel(first.requestId), false);
  assert.equal(cancel(next.requestId), true);
  assert.deepEqual(await transform(first), { ok: false, code: 'BUSY' });
  finishRead.resolve();
  assert.deepEqual(await waiting, { ok: false, code: 'CANCELLED' });
  assert.equal(sends, 0);
});

test('only the original trusted frame and its current ID may cancel; a late reply is discarded before the next send', async () => {
  const started = Promise.withResolvers();
  const transport = Promise.withResolvers();
  const mode = {};
  const { transform, cancel, owner } = client(async (_url, { signal }) => {
    started.resolve(signal);
    return transport.promise;
  }, mode);
  const image = { tool: 'sketch', image: input, requestId: randomUUID() };
  const pending = transform(image);
  const signal = await started.promise;
  mode.trusted = false;
  assert.equal(cancel(image.requestId), false);
  mode.trusted = true;
  for (const id of [randomUUID(), '', undefined, null])
    assert.equal(cancel(id), false);
  assert.equal(cancel(image.requestId, { ...owner, sender: {} }), false);
  assert.equal(cancel(image.requestId, { ...owner, senderFrame: {} }), false);
  assert.equal(signal.aborted, false);
  assert.equal(cancel(image.requestId), true);
  assert.equal(cancel(image.requestId), false);
  assert.equal(signal.aborted, true);
  assert.deepEqual(await transform({ ...image, requestId: randomUUID() }), {
    ok: false,
    code: 'BUSY',
  });
  let discarded = false;
  transport.resolve(
    new Response(
      new ReadableStream({
        cancel() {
          discarded = true;
        },
      }),
    ),
  );
  assert.deepEqual(await pending, { ok: false, code: 'CANCELLED' });
  assert.equal(discarded, true);
  assert.equal(cancel(image.requestId), false);
});

test('manual cancellation and timeout interrupt a body read with distinct outcomes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const code of ['CANCELLED', 'TIMEOUT']) {
    const reading = Promise.withResolvers();
    const releaseStream = Promise.withResolvers();
    let streamCancelled = false;
    const { transform, cancel } = client(
      async () =>
        new Response(
          new ReadableStream(
            {
              pull() {
                reading.resolve();
              },
              cancel() {
                streamCancelled = true;
                return releaseStream.promise;
              },
            },
            { highWaterMark: 0 },
          ),
        ),
    );
    const id = randomUUID();
    const pending = transform({ tool: 'lineart', image: input, requestId: id });
    await reading.promise;
    if (code === 'CANCELLED') assert.equal(cancel(id), true);
    t.mock.timers.tick(90000);
    assert.equal(cancel(id), false);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(await transform({ tool: 'lineart', image: input }), {
      ok: false,
      code: 'BUSY',
    });
    releaseStream.resolve();
    assert.deepEqual(await pending, { ok: false, code });
    assert.equal(streamCancelled, true);
  }
});
