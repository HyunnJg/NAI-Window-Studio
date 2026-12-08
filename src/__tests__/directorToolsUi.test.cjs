const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { act, create } = require('react-test-renderer');
const sharp = require('sharp');
require.extensions['.css'] = () => {};
const DirectorTools = require('../renderer/componenets/DirectorTools').default;
const prepareDirectorInput =
  require('../renderer/generation/directorInput').default;

const fixture = (channels = 3) =>
  sharp({
    create: {
      width: 8,
      height: 5,
      channels,
      background: { r: 64, g: 82, b: 96, alpha: 0.5 },
    },
  });
const tick = () => new Promise((resolve) => setImmediate(resolve));

async function openDialog(t, props = {}) {
  const source = new Blob([await fixture().png().toBuffer()], {
    type: 'image/png',
  });
  let renderer;
  await act(async () => {
    renderer = create(
      React.createElement(DirectorTools, {
        source,
        offline: false,
        onUse() {},
        onClose() {},
        ...props,
      }),
      {
        createNodeMock: (element) =>
          element.type === 'dialog' ? { showModal() {}, close() {} } : {},
      },
    );
    await tick();
  });
  t.after(() => act(() => renderer.unmount()));
  const byId = (id) => renderer.root.findByProps({ 'data-testid': id });
  const choose = (name) =>
    act(() =>
      renderer.root
        .findAllByType('button')
        .find((b) => b.children.includes(name))
        .props.onClick(),
    );
  const inputImages = renderer.root.findAllByProps({
    'data-testid': 'director-input-image',
  });
  if (inputImages.length) act(() => inputImages[0].props.onLoad());
  return { renderer, byId, choose, source };
}

test('transforms only on command and exports or reuses the chosen background result', async (t) => {
  const requests = [],
    used = [];
  const bytes = await fixture().png().toBuffer();
  const second = await fixture().negate().png().toBuffer();
  let reply = { ok: true, images: [bytes, second] };
  const originalWindow = global.window;
  global.window = {
    electron: {
      directorTools: {
        transform: async (request) => {
          requests.push(request);
          return reply;
        },
      },
    },
  };
  t.after(() => {
    global.window = originalWindow;
  });

  const saved = [];
  const { renderer, byId, choose } = await openDialog(t, {
    onSave: async (tool, source, cuts) => saved.push({tool, source, cuts}),
    onUse: (file) => used.push(file),
  });
  assert.match(JSON.stringify(renderer.toJSON()), /0 Anlas/);
  assert.equal(
    renderer.root.findAllByProps({ 'aria-pressed': false }).length,
    6,
  );
  choose('배경 제거');
  const measurements = /512×512 \(0\.26 MP\) 실측 20 Anlas · 832×1216 \(1\.01 MP\) 실측 65 Anlas/;
  assert.match(JSON.stringify(renderer.toJSON()), measurements);
  assert.equal(requests.length, 0);
  await act(async () => {
    await byId('director-transform').props.onClick();
  });
  assert.equal(requests.length, 0);
  assert.ok(byId('director-review'));
  assert.match(JSON.stringify(renderer.toJSON()), measurements);
  assert.match(JSON.stringify(renderer.toJSON()), /정확한 차감액/);
  act(() => byId('director-review-back').props.onClick());
  assert.equal(requests.length, 0);
  await act(async () => {
    await byId('director-transform').props.onClick();
  });
  await act(async () => {
    await byId('director-confirm-send').props.onClick();
  });
  assert.match(requests[0].requestId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(requests[0], {
    requestId: requests[0].requestId,
    tool: 'bg-removal',
    image: new Uint8Array(bytes),
  });
  assert.equal(saved.length, 1);
  assert.equal(saved[0].tool, 'bg-removal');
  assert.deepEqual(saved[0].cuts.map(cut => Buffer.from(cut.bytes)), [bytes, second]);
  const firstURL = byId('director-export').props.href;
  act(() =>
    byId('director-result-select').props.onChange({ target: { value: '1' } }),
  );
  assert.equal(
    byId('director-export').props.download,
    'sdstudio-bg-removal-2.png',
  );
  assert.notEqual(byId('director-export').props.href, firstURL);
  act(() => byId('director-use').props.onClick());
  assert.equal(used[0].name, 'sdstudio-bg-removal-2.png');
  assert.deepEqual(Buffer.from(await used[0].arrayBuffer()), second);

  choose('선화');
  reply = { ok: false, code: 'HTTP_ERROR' };
  await act(async () => {
    await byId('director-transform').props.onClick();
  });
  assert.match(
    renderer.root.findByProps({ role: 'alert' }).children[0],
    /NovelAI/,
  );
  assert.equal(
    byId('director-export').props.download,
    'sdstudio-bg-removal-2.png',
  );

  await act(async () => {
    choose('이어서 변환');
    await tick();
  });
  assert.equal(
    renderer.root.findAllByProps({ 'data-testid': 'director-export' }).length,
    0,
  );
  act(() => byId('director-input-image').props.onLoad());
  await act(async () => {
    await byId('director-transform').props.onClick();
  });
  assert.deepEqual(Buffer.from(requests[2].image), second);
});

test('offline mode disables server calls and allows only valid local palette choices', async (t) => {
  const { renderer, byId, choose } = await openDialog(t, { offline: true });
  assert.equal(byId('director-transform').props.disabled, false);
  choose('표정 변경');
  assert.equal(byId('director-transform').props.disabled, true);
  await act(async () => {
    await byId('director-transform').props.onClick();
  });
  assert.equal(renderer.root.findAllByProps({ role: 'alert' }).length, 0);
  choose('픽셀 스냅');
  act(() =>
    renderer.root
      .findByType('select')
      .props.onChange({ target: { value: 'custom' } }),
  );
  const changeColors = (colors) =>
    act(() =>
      renderer.root
        .findByProps({ type: 'text' })
        .props.onChange({ target: { value: colors } }),
    );
  changeColors('#abc not-a-color');
  assert.equal(byId('director-transform').props.disabled, true);
  changeColors('#332244 #ffdddd');
  assert.equal(byId('director-transform').props.disabled, false);
});

test('JPEG, lossy/lossless/extended WebP are size checked and normalized to a single PNG', async (t) => {
  const originals = [global.createImageBitmap, global.OffscreenCanvas];
  t.after(() => {
    [global.createImageBitmap, global.OffscreenCanvas] = originals;
  });
  let closed = 0;
  global.createImageBitmap = async () => ({
    width: 8,
    height: 5,
    close() {
      closed++;
    },
  });
  const encoded = new Blob([await fixture().png().toBuffer()], {
    type: 'image/png',
  });
  global.OffscreenCanvas = class {
    getContext() {
      return { drawImage() {} };
    }
    async convertToBlob(options) {
      assert.equal(options.type, 'image/png');
      return encoded;
    }
  };
  for (const buffer of await Promise.all([
    fixture().jpeg().toBuffer(),
    fixture().webp().toBuffer(),
    fixture().webp({ lossless: true }).toBuffer(),
    fixture(4).webp().toBuffer(),
  ])) {
    const prepared = await prepareDirectorInput(new Blob([buffer]));
    assert.deepEqual(prepared, { png: encoded, width: 8, height: 5 });
  }
  assert.equal(closed, 4);
  const oversized = Buffer.from(await fixture().png().toBuffer());
  oversized.writeUInt32BE(100000, 16);
  oversized.writeUInt32BE(100000, 20);
  await assert.rejects(
    () => prepareDirectorInput(new Blob([oversized])),
    /16메가픽셀/,
  );
  await assert.rejects(
    () => prepareDirectorInput(new Blob(['unsupported'])),
    /PNG, JPEG 또는 WebP/,
  );
});

function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function installBridge(t, transform, cancel = async () => true) {
  const original = global.window;
  global.window = { electron: { directorTools: { transform, cancel } } };
  t.after(() => {
    global.window = original;
  });
}

test('large remote transforms review the current source and options; one million pixels uses one action', async (t) => {
  const requests = [];
  installBridge(t, async (request) => {
    requests.push(request);
    return { ok: false, code: 'DIRECTOR_INVALID_REQUEST' };
  });
  const file = async (name, width, height) =>
    new File(
      [
        await sharp({
          create: { width, height, channels: 3, background: '#fff' },
        })
          .png()
          .toBuffer(),
      ],
      name,
      { type: 'image/png' },
    );
  const source = await file('큰 그림.png', 1001, 1000);
  const { renderer, byId, choose } = await openDialog(t, { source });
  choose('채색');
  const click = (id) =>
    act(async () => {
      await byId(id).props.onClick();
    });
  const reviewCount = () =>
    renderer.root.findAllByProps({ 'data-testid': 'director-review' }).length;
  await click('director-transform');
  assert.ok(byId('director-review'));
  assert.match(JSON.stringify(renderer.toJSON()), /큰 그림.png/);
  assert.ok(byId('director-review').findAllByType('p')[0].children.includes('1.001'));
  assert.match(JSON.stringify(renderer.toJSON()), /960×1024 \(0\.98 MP\)에서 각각 실측 0 Anlas/);
  assert.doesNotMatch(JSON.stringify(renderer.toJSON()), /65 Anlas/);
  act(() =>
    renderer.root
      .findByProps({ id: 'director-prompt' })
      .props.onChange({ target: { value: 'blue eyes' } }),
  );
  assert.equal(reviewCount(), 0);
  await click('director-transform');
  choose('스케치');
  assert.equal(reviewCount(), 0);
  await click('director-transform');
  const smaller = await file('작은 그림.png', 1000, 1000);
  await act(async () => {
    renderer.update(
      React.createElement(DirectorTools, {
        source: smaller,
        offline: false,
        onClose() {},
        onUse() {},
      }),
    );
    await tick();
  });
  assert.equal(reviewCount(), 0);
  assert.equal(requests.length, 0);
  act(() => byId('director-input-image').props.onLoad());
  await click('director-transform');
  assert.equal(requests.length, 1);
  assert.match(JSON.stringify(renderer.toJSON()), /이미지 크기와 도구 옵션/);
});

test('cancel addresses the in-flight request, permits retry and ignores its late result', async (t) => {
  const requests = [],
    cancels = [];
  installBridge(
    t,
    (request) => {
      const response = deferred();
      requests.push({ request, response });
      return response.promise;
    },
    async (id) => {
      cancels.push(id);
      return true;
    },
  );
  const { renderer, byId, choose } = await openDialog(t);
  choose('배경 제거');
  await act(async () => {
    await byId('director-transform').props.onClick();
  });
  let first;
  await act(async () => {
    const confirm = byId('director-confirm-send').props.onClick;
    first = confirm();
    await confirm();
    await tick();
  });
  assert.equal(requests.length, 1);
  act(() => byId('director-cancel').props.onClick());
  assert.deepEqual(cancels, [requests[0].request.requestId]);
  assert.match(JSON.stringify(renderer.toJSON()), /이미 전송한 요청은 Anlas/);
  await act(async () => {
    await byId('director-transform').props.onClick();
  });
  assert.ok(byId('director-review'));
  let retry;
  await act(async () => {
    retry = byId('director-confirm-send').props.onClick();
    await tick();
  });
  assert.notEqual(requests[1].request.requestId, requests[0].request.requestId);
  await act(async () => {
    requests[0].response.resolve({ ok: true, images: [new Uint8Array([1])] });
    await first;
  });
  assert.ok(byId('director-cancel'));
  assert.equal(
    renderer.root.findAllByProps({ 'data-testid': 'director-output-image' })
      .length,
    0,
  );
  act(() => renderer.unmount());
  assert.deepEqual(
    cancels,
    requests.map(({ request }) => request.requestId),
  );
  await act(async () => {
    requests[1].response.resolve({ ok: false, code: 'CANCELLED' });
    await retry;
  });
});

test('cancelling during input preparation prevents remote dispatch and cancellation IPC', async (t) => {
  const calls = [];
  installBridge(
    t,
    async (request) => {
      calls.push(request);
    },
    async (id) => {
      calls.push(id);
    },
  );
  const bytes = await fixture().png().toBuffer();
  const source = new Blob([bytes]);
  const gate = deferred();
  source.arrayBuffer = () => gate.promise;
  const { renderer, byId, choose } = await openDialog(t, { source });
  choose('선화');
  let run;
  await act(async () => {
    run = byId('director-transform').props.onClick();
    await tick();
  });
  act(() => byId('director-cancel').props.onClick());
  await act(async () => {
    gate.resolve(bytes.buffer);
    await run;
  });
  assert.deepEqual(calls, []);
  assert.match(
    JSON.stringify(byId('director-status').children),
    /중단했습니다/,
  );
  assert.equal(renderer.root.findAllByProps({ role: 'alert' }).length, 0);
  assert.equal(byId('director-transform').props.disabled, false);
});

test('pixel snap cancellation signals the local operation without a server call', async (t) => {
  const calls = [];
  installBridge(
    t,
    async (request) => {
      calls.push(request);
    },
    async (id) => {
      calls.push(id);
    },
  );
  const original = global.document;
  global.document = {
    createElement: () => ({
      getContext: () => ({
        drawImage() {},
        getImageData() {
          return {};
        },
      }),
    }),
  };
  t.after(() => {
    global.document = original;
  });
  let signal;
  const gate = deferred();
  t.mock.method(
    require('../renderer/generation/pixelSnap'),
    'pixelSnap',
    (_source, _options, s) => {
      signal = s;
      return gate.promise;
    },
  );
  const { renderer, byId } = await openDialog(t);
  let run;
  await act(async () => {
    run = byId('director-transform').props.onClick();
    await tick();
  });
  assert.equal(signal.aborted, false);
  act(() => byId('director-cancel').props.onClick());
  assert.equal(signal.aborted, true);
  await act(async () => {
    gate.resolve({});
    await run;
  });
  assert.deepEqual(calls, []);
  assert.equal(renderer.root.findAllByProps({ role: 'alert' }).length, 0);
});
