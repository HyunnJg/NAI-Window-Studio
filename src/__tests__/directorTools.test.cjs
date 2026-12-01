const assert = require('node:assert/strict');
const { test } = require('node:test');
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
  let transform;
  const store = {
    revision: 0,
    read: async () => {
      mode.onRead?.();
      return 'synthetic-fixture-token';
    },
  };
  registerDirectorTools(
    {
      handle: (name, fn) => {
        assert.equal(name, 'nai-director-transform');
        transform = (input) => fn({}, input);
      },
    },
    store,
    () => !!mode.offline,
    () => mode.trusted !== false,
    request,
  );
  return { transform, store };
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
  const mode = { offline: true };
  const image = { tool: 'lineart', image: input };
  const { transform, store } = client(async () => {
    calls++;
    store.revision++;
    return new Response(null, { status: 401 });
  }, mode);
  assert.deepEqual(await transform(image), { ok: false, code: 'OFFLINE' });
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
  ])
    assert.deepEqual(await transform({ ...image, ...invalid }), {
      ok: false,
      code: 'INVALID_INPUT',
    });
  assert.equal(calls, 0);
  assert.deepEqual(await transform(image), { ok: false, code: 'CANCELLED' });
  assert.equal(calls, 1);
});

test('HTTP failures return actionable codes without a retry or raw server response', async () => {
  for (const [status, code] of [
    [401, 'DIRECTOR_ACCESS_DENIED'],
    [403, 'DIRECTOR_ACCESS_DENIED'],
    [402, 'DIRECTOR_PAYMENT_REQUIRED'],
    [429, 'DIRECTOR_RATE_LIMITED'],
    [500, 'DIRECTOR_SERVICE_ERROR'],
    [503, 'DIRECTOR_SERVICE_ERROR'],
    [422, 'HTTP_ERROR'],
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
