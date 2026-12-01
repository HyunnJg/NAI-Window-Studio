const assert = require('node:assert/strict');
const { test } = require('node:test');
const { pixelSnap } = require('../renderer/generation/pixelSnap');

const options = { palette: 'off', avoidOverRefining: true, upscale: false };
function raster(width, height, colorAt) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set(colorAt(x, y), 4 * (y * width + x));
  }
  return { width, height, data };
}
const checker = (x, y) => (x + y) % 2 ? [205, 15, 65, 128] : [30, 85, 180, 255];

test('pixel snap resolves a regular RGBA grid and restores it at input size without modifying its source', async () => {
  const input = raster(32, 36, (x, y) => checker(Math.floor(x / 4), Math.floor(y / 3)));
  const before = input.data.slice();
  assert.deepEqual(await pixelSnap(input, options), raster(8, 12, checker));
  assert.deepEqual(await pixelSnap(input, { ...options, upscale: true }), input);
  assert.deepEqual(input.data, before);
});

test('pixel snap keeps a partial first cell in a cropped grid', async () => {
  const input = raster(30, 32, (x, y) => checker(Math.floor((x + 2) / 4), Math.floor(y / 4)));
  assert.deepEqual(await pixelSnap(input, options), raster(8, 8, checker));
});

test('pixel snap can retain finer detail inside coarse grid cells', async () => {
  const input = raster(48, 32, (x, y) => {
    const base = (Math.floor(x / 4) + Math.floor(y / 4)) % 2 ? 180 : 0;
    const shade = base + (x % 4 >= 2 ? 45 : 0);
    return [shade, shade, shade, 255];
  });
  const coarse = await pixelSnap(input, options);
  const fine = await pixelSnap(input, { ...options, avoidOverRefining: false });
  assert.equal(coarse.width, 12);
  assert.equal(fine.width, 24);
  assert.equal(coarse.height, fine.height);
});

test('palettes constrain visible colors and keep alpha, including a transparent image', async () => {
  const flat = raster(2, 2, (x, y) => [20, 38, 72, x ? 150 : y * 255]);
  assert.deepEqual(await pixelSnap(flat, { ...options, palette: 'custom', customPalette: ['#ffffff'] }),
    raster(2, 2, (x, y) => x || y ? [255, 255, 255, x ? 150 : 255] : [20, 38, 72, 0]));
  const transparent = raster(5, 5, () => [10, 20, 30, 0]);
  assert.deepEqual(await pixelSnap(transparent, { ...options, palette: 'auto' }), transparent);
  const gradient = raster(100, 100, (x, y) => [x * 2, y * 2, (x + y) % 255, 255]);
  const auto = await pixelSnap(gradient, { ...options, palette: 'auto' });
  assert.ok(new Set(new Uint32Array(auto.data.buffer)).size <= 32);
  assert.ok(new Set(new Uint32Array(auto.data.buffer)).size > 8);
});

test('invalid palette and oversized or incomplete rasters are refused', async () => {
  const input = raster(1, 1, () => [0, 0, 0, 255]);
  for (const customPalette of [[], ['#red'], Array(65).fill('#000000')]) {
    await assert.rejects(pixelSnap(input, { ...options, palette: 'custom', customPalette }), /팔레트/);
  }
  for (const size of [[8193, 1], [5120, 5120], [4, 1], [0, 0]]) {
    await assert.rejects(pixelSnap({ ...input, width: size[0], height: size[1] }, options), /크기/);
  }
});

test('fine RGBA noise is not mistaken for a coarse pixel grid', async () => {
  let seed = 1;
  const input = raster(832, 135, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return [seed >>> 24, (seed >>> 16) & 255, (seed >>> 8) & 255, seed & 255];
  });
  assert.deepEqual(await pixelSnap(input, options), input);
});

test('cancelled processing rejects before producing output', async () => {
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(pixelSnap(raster(1, 1, () => [2, 4, 8, 32]), options, abort.signal), { name: 'AbortError' });
});
