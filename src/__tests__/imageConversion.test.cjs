const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const { conversionDefaults } = require('../imageConversion');
const {
  convertImage,
  writeConverted,
  default: register,
} = require('../main/imageConversion');
const { inspectPNG } = require('../renderer/metadata/pngMetadata');
const { png } = require('./fixtures/nai/png.cjs');
const options = (extra) => ({ ...conversionDefaults, ...extra });
const chunks = (bytes) =>
  inspectPNG(bytes).texts.map((c) => Buffer.from(c.bytes).toString());
const comment = 'Comment\0{"seed":0,"fixture":true}';

for (const format of ['png', 'jpg', 'webp']) {
  test(
    format + ' keeps optional generation text across a round trip',
    async () => {
      const result = await convertImage(
        png(),
        options({ format, keepMetadata: true }),
      );
      assert.equal(
        (await sharp(result).metadata()).format,
        format === 'jpg' ? 'jpeg' : format,
      );
      const restored = await convertImage(
        result,
        options({ format: 'png', keepMetadata: true }),
      );
      assert.ok(chunks(restored).includes(comment));
      const stripped = await convertImage(result, options({ format }));
      assert.equal((await sharp(stripped).metadata()).xmp, undefined);
      assert.ok(
        !chunks(
          await convertImage(
            stripped,
            options({ format: 'png', keepMetadata: true }),
          ),
        ).includes(comment),
      );
    },
  );
}
test('resize respects aspect ratio, lossless WebP alpha and white JPG matte', async () => {
  const out = await convertImage(
    png(),
    options({ width: 10, height: 8, lossless: true }),
  );
  const meta = await sharp(out).metadata();
  assert.deepEqual([meta.width, meta.height, meta.hasAlpha], [10, 5, true]);
  const raw = await sharp(
    await convertImage(png(), options({ lossless: true })),
  )
    .raw()
    .toBuffer();
  assert.deepEqual([...raw.subarray(3)], [0, 17, 18, 19, 255]);
  const jpg = await convertImage(
    png(),
    options({ format: 'jpg', quality: 100 }),
  );
  const rgb = await sharp(jpg).raw().toBuffer();
  assert.ok(rgb.subarray(0, 3).every((v) => v >= 250));
  await assert.rejects(convertImage(png(), options({ width: 16384 })), /크기/);
  await assert.rejects(convertImage(png(), options({ quality: 0 })), /설정/);
  await assert.rejects(convertImage(Buffer.from('bad'), options({})));
});
test('folder grant, source routing and exclusive output names', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sd-conversion-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const profile = path.join(dir, 'profile');
  await fs.mkdir(profile);
  const handlers = new Map();
  const store = {
    async image(projectId, imageId) {
      assert.deepEqual([projectId, imageId], ['project', 'cut']);
      return png();
    },
  };
  let selection = profile;
  register(
    { handle: (key, handler) => handlers.set(key, handler) },
    store,
    profile,
    (event) => event === 'app',
    async () => selection,
  );
  const choose = (event) => handlers.get('workspace-convert-folder')(event);
  assert.equal((await choose('app')).ok, false);
  selection = dir;
  assert.equal((await choose('other')).ok, false);
  const {
    value: { token },
  } = await choose('app');
  const convert = (...args) => handlers.get('workspace-convert-image')(...args);
  const source = { projectId: 'project', imageId: 'cut', name: '../con.png' };
  assert.equal((await convert('app', 'wrong', source, options({}))).ok, false);
  assert.equal((await convert('other', token, source, options({}))).ok, false);
  assert.equal(
    (
      await convert(
        'app',
        token,
        { name: 'broken', bytes: new Uint8Array(0) },
        options({}),
      )
    ).ok,
    false,
  );
  const original = Buffer.from('existing');
  await fs.writeFile(path.join(dir, '_con.webp'), original);
  assert.deepEqual(await convert('app', token, source, options({})), {
    ok: true,
    value: '_con (2).webp',
  });
  assert.deepEqual(await fs.readFile(path.join(dir, '_con.webp')), original);
  const file = await writeConverted(dir, 'sample.png', 'png', png());
  assert.equal(file, 'sample.png');
});

const { fixture, metadata } = require('./fixtures/nai/metadataPNG.cjs');
const {
  readAlphaMetadata,
  readPNGMetadata,
} = require('../renderer/metadata/pngMetadata');

async function decoded(input) {
  const { data, info } = await sharp(input)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data };
}
test('remove the whole NovelAI alpha payload in PNG and both WebP modes, including from WebP input', async () => {
  const { bytes } = fixture(undefined, { format: 'alpha' });
  const oldWebP = await sharp(bytes).webp().toBuffer();
  const signal = new AbortController().signal;
  for (const input of [bytes, oldWebP]) {
    assert.ok(
      (await readAlphaMetadata(await decoded(input), signal)).comment.prompt,
    );
    for (const args of [
      { format: 'png' },
      { format: 'webp' },
      { format: 'webp', lossless: true },
    ]) {
      const result = await convertImage(input, options(args));
      const pixels = await decoded(result);
      assert.equal(await readAlphaMetadata(pixels, signal), undefined);
      for (let i = 3; i < pixels.data.length; i += 4)
        assert.equal(pixels.data[i], 255);
    }
  }
});
test('marked transparent art retains alpha within one level; ordinary alpha stays exact', async () => {
  const { pixels } = fixture(undefined, { format: 'alpha' });
  for (let i = 3; i < pixels.data.length; i += 4) {
    pixels.data[i] = ((Math.floor(i / 4) % 127) * 2) | (pixels.data[i] & 1);
  }
  async function convert() {
    const png = await sharp(pixels.data, {
      raw: { width: pixels.width, height: pixels.height, channels: 4 },
    })
      .png()
      .toBuffer();
    return (await decoded(await convertImage(png, options({ format: 'png' }))))
      .data;
  }
  const marked = await convert();
  for (let i = 3; i < marked.length; i += 4)
    assert.equal(marked[i], pixels.data[i] & 0xfe);
  pixels.data[3] ^= 1;
  assert.deepEqual(Buffer.from(await convert()), Buffer.from(pixels.data));
});
test('keep alpha-only generation data through resize, JPG and WebP back to PNG', async () => {
  const { bytes } = fixture(undefined, { format: 'alpha' });
  const expected = JSON.parse(metadata().Comment);
  for (const input of [bytes, await sharp(bytes).webp().toBuffer()]) {
    for (const format of ['png', 'webp', 'jpg']) {
      const small = await convertImage(
        input,
        options({ format, width: 24, keepMetadata: true }),
      );
      const back = await convertImage(
        small,
        options({ format: 'png', keepMetadata: true }),
      );
      const parsed = await readPNGMetadata(back);
      assert.equal(parsed.source, 'text');
      assert.deepEqual(parsed.comment, expected);
      assert.equal(parsed.sourceLabel, metadata().Source);
    }
  }
  const both = fixture(undefined, {
    format: 'itxt',
    alpha: { Comment: JSON.stringify({ prompt: 'other' }) },
  });
  const parsed = await readPNGMetadata(
    await convertImage(
      both.bytes,
      options({ format: 'png', keepMetadata: true }),
    ),
  );
  assert.deepEqual(parsed.comment, expected);
});
