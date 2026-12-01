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

  const { renderer, byId, choose } = await openDialog(t, {
    onUse: (file) => used.push(file),
  });
  assert.match(JSON.stringify(renderer.toJSON()), /0 Anlas/);
  assert.equal(
    renderer.root.findAllByProps({ 'aria-pressed': false }).length,
    6,
  );
  choose('배경 제거');
  assert.match(JSON.stringify(renderer.toJSON()), /512×512 실측 20 Anlas/);
  assert.equal(requests.length, 0);
  await act(async () => {
    await byId('director-transform').props.onClick();
  });
  assert.deepEqual(requests[0], {
    tool: 'bg-removal',
    image: new Uint8Array(bytes),
  });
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
