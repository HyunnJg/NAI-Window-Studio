const test = require('node:test');
const assert = require('node:assert/strict');
const {
  maskGrid,
  selectMask,
  MASK_PIXELS,
  MASK_SIDE,
} = require('../renderer/generation/maskSelection');
const { sleeve, measure } = require('./fixtures/maskSleeve.cjs');

test('work grid is bounded on large, small and very wide sources', () => {
  for (const size of [
    [1024, 1536],
    [2048, 1536],
    [49152, 64],
    [64, 49152],
    [128, 128],
  ]) {
    const { width, height } = maskGrid(...size);
    assert.ok(width * height <= MASK_PIXELS);
    assert.ok(
      width >= 1 && height >= 1 && Math.max(width, height) <= MASK_SIDE,
    );
    assert.ok(width <= size[0] && height <= size[1]);
  }
  assert.deepEqual(maskGrid(1024, 1536), { width: 512, height: 768 });
});

test('selection requires both hints and valid grid sizes, and excludes equal-cost pixels', () => {
  const pic = {
    width: 5,
    height: 5,
    rgba: new Uint8ClampedArray(100),
    marks: new Uint8Array(25),
  };
  assert.throws(() => selectMask(pic), /MASK_INPUT/);
  pic.marks[11] = 1;
  assert.throws(() => selectMask(pic), /MASK_INPUT/);
  pic.marks[13] = 2;
  assert.throws(() => selectMask({ ...pic, height: 6 }), /MASK_INPUT/);
  assert.throws(
    () => selectMask({ ...pic, rgba: pic.rgba.slice(4) }),
    /MASK_INPUT/,
  );
  const result = selectMask(pic);
  assert.deepEqual([...result.slice(10, 15)], [1, 1, 0, 0, 0]);
  assert.equal(result[1], 0);
});

test('color and alpha edges stop growth, with no wrapping between rows', () => {
  const pic = {
    width: 30,
    height: 30,
    rgba: new Uint8ClampedArray(3600),
    marks: new Uint8Array(900),
  };
  pic.marks[60] = 1;
  pic.marks[800] = 2;
  pic.rgba[4 * 61 + 3] = 255;
  pic.rgba[4 * 90] = 255;
  const result = selectMask(pic);
  for (const index of [59, 61, 90, 800, 899]) assert.equal(result[index], 0);
  assert.equal(result[60], 1);
});

test('another inclusion extends a broad, flat area beyond the local radius', () => {
  const width = 100;
  const marks = new Uint8Array(width * width);
  const pic = {
    width,
    height: width,
    marks,
    rgba: new Uint8ClampedArray(4 * marks.length),
  };
  const row = 50 * width;
  marks[row + 20] = 1;
  marks[row + 90] = 2;
  assert.equal(selectMask(pic)[row + 60], 0);
  marks[row + 60] = 1;
  const extended = selectMask(pic);
  assert.ok(extended.slice(row + 10, row + 71).every((pixel) => pixel === 1));
  assert.equal(extended[row + 90], 0);
});

test('a seam bounds the sleeve, while connected cloth benefits from another exclusion', () => {
  for (const joined of [false, true]) {
    const chart = sleeve(512, 768, joined);
    const marks = new Uint8Array(512 * 768);
    function mark(offset, label) {
      for (let y = 230; y <= 430; y++)
        marks[y * 512 + Math.round(136 - 0.12 * (y - 320)) + offset] = label;
    }
    mark(0, 1);
    marks[490 * 512 + 116] = 2;
    const before = structuredClone({ chart, marks });
    const stats = () => measure(chart.truth, selectMask({ ...chart, marks }));
    const first = stats();
    assert.deepEqual({ chart, marks }, before);
    assert.equal(first.sleeve, 100);
    assert.equal(first.hand, 0);
    assert.equal(first.background, 0);
    if (!joined) assert.equal(first.torso, 0);
    else {
      mark(86, 2);
      const refined = stats();
      assert.ok(refined.torso <= first.torso);
      assert.ok(refined.torso < 1 && refined.sleeve > 98);
    }
  }
});
